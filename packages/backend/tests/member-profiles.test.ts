import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Member profiles (docs/plans/team-launch.md 2.2): a member edits their own,
// `member:manage` edits anyone's, guests have none, reads never cross
// workspaces, and the view carries load from assigned threads.

interface Viewer {
  organizationId: string;
  permissions: Record<string, string[]>;
  userId: string;
}

const ORG = "org_1";
const OTHER_ORG = "org_2";
const NOW = 1_800_000_000_000;

const MEMBERS: Record<
  string,
  { name: string; role: string; userId: string }[]
> = {
  [ORG]: [
    { userId: "u_admin", name: "Ada Admin", role: "admin" },
    { userId: "u_sara", name: "Sara Ali", role: "member" },
    { userId: "u_omar", name: "Omar Nasser", role: "member" },
    { userId: "u_gina", name: "Gina Guest", role: "guest" },
  ],
  [OTHER_ORG]: [{ userId: "u_eve", name: "Eve Outsider", role: "owner" }],
};

const ADMIN: Viewer = {
  userId: "u_admin",
  organizationId: ORG,
  permissions: { member: ["manage"], thread: ["create"] },
};
const SARA: Viewer = {
  userId: "u_sara",
  organizationId: ORG,
  permissions: { thread: ["create"] },
};
const GINA: Viewer = {
  userId: "u_gina",
  organizationId: ORG,
  permissions: { thread: ["create"] },
};
const EVE: Viewer = {
  userId: "u_eve",
  organizationId: OTHER_ORG,
  permissions: { member: ["manage"] },
};

let viewer: Viewer | null = SARA;

const active = () =>
  viewer
    ? {
        userId: viewer.userId,
        access: { organization: { id: viewer.organizationId } },
        permissions: viewer.permissions,
        isFallback: false,
      }
    : null;

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    return Promise.resolve(current);
  },
  requirePermission: () => Promise.resolve(active()),
}));

const memberProfiles = await import("../convex/memberProfiles");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

const REFERENCE_PATH = Symbol.for("toReferencePath");
const refName = (ref: unknown): string => {
  const path: unknown = Reflect.get(ref as object, REFERENCE_PATH);
  if (typeof path === "string") {
    return path;
  }
  try {
    return getFunctionName(ref as never);
  } catch {
    return "";
  }
};

let db: FakeDb;
let ctx: Record<string, unknown>;

const callRef = (ref: unknown, args: unknown) => {
  if (refName(ref).endsWith("listMembers")) {
    const { organizationId } = args as { organizationId: string };
    return Promise.resolve(
      (MEMBERS[organizationId] ?? []).map((member, index) => ({
        memberId: `m_${member.userId}`,
        userId: member.userId,
        role: member.role,
        createdAt: index,
        name: member.name,
        email: `${member.userId}@acme.test`,
        image: null,
      }))
    );
  }
  // Rate limiter: always allow.
  return Promise.resolve({ ok: true, retryAfter: undefined });
};

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      const data = error.data as { code: string; message: string } | string;
      return typeof data === "string" ? { code: data, message: data } : data;
    }
    throw error;
  }
  throw new Error("expected an error");
};

const insertRepo = async (organizationId = ORG) =>
  await db.insert("repositories", {
    organizationId,
    installationId: "githubInstallations:0",
    githubRepoId: 1,
    owner: "acme",
    name: "api",
    fullName: "acme/api",
    defaultBranch: "main",
    private: true,
    htmlUrl: "https://github.com/acme/api",
    cloneUrl: "https://github.com/acme/api.git",
    addedAt: 1,
    updatedAt: 1,
    sandboxSize: "small",
  });

const profileOf = (userId: string) =>
  db.rows("memberProfiles").find((row) => row.userId === userId);

interface View {
  away: boolean;
  canEdit: boolean;
  capacity: number;
  effectiveCapacity: number;
  hasProfile: boolean;
  load: number;
  loadText: string;
  owns: string[];
  userId: string;
}

beforeEach(() => {
  db = new FakeDb();
  viewer = SARA;
  ctx = { db, runQuery: callRef, runMutation: callRef };
});

describe("editing", () => {
  test("a member edits their own profile; inputs are normalized", async () => {
    const repoId = await insertRepo();
    await run(memberProfiles.upsert, {
      areas: ["Billing", "billing"],
      ownership: [{ repositoryId: repoId, paths: ["./src/payments/**/"] }],
      skills: ["Postgres"],
      availability: "limited",
    });
    expect(profileOf("u_sara")).toMatchObject({
      organizationId: ORG,
      areas: ["billing"],
      ownership: [{ repositoryId: repoId, paths: ["src/payments/**"] }],
      skills: ["postgres"],
      capacity: 10,
      availability: "limited",
      updatedBy: "u_sara",
    });
    const view = await run<View>(memberProfiles.get, { now: NOW });
    expect(view).toMatchObject({
      userId: "u_sara",
      hasProfile: true,
      canEdit: true,
      effectiveCapacity: 5,
      loadText: "0/5",
      owns: ["billing", "acme/api: src/payments/**"],
    });
  });

  test("a member can't edit someone else's profile", async () => {
    const error = await errorOf(
      run(memberProfiles.upsert, { userId: "u_omar", areas: ["auth"] })
    );
    expect(error.code).toBe("forbidden");
    expect(profileOf("u_omar")).toBeUndefined();
    const omar = await run<View>(memberProfiles.get, {
      userId: "u_omar",
      now: NOW,
    });
    expect(omar.canEdit).toBe(false);
  });

  test("member:manage edits anyone's", async () => {
    viewer = ADMIN;
    await run(memberProfiles.upsert, { userId: "u_omar", capacity: 6 });
    expect(profileOf("u_omar")).toMatchObject({
      capacity: 6,
      updatedBy: "u_admin",
    });
  });

  test("guests have no profile", async () => {
    viewer = GINA;
    const own = await errorOf(run(memberProfiles.upsert, { areas: ["ios"] }));
    expect(own.code).toBe("invalid");
    viewer = ADMIN;
    const managed = await errorOf(
      run(memberProfiles.upsert, { userId: "u_gina", areas: ["ios"] })
    );
    expect(managed.code).toBe("invalid");
    expect(db.rows("memberProfiles")).toHaveLength(0);
  });

  test("another workspace's repository, an outside backup or a bad glob is refused", async () => {
    const foreignRepo = await insertRepo(OTHER_ORG);
    const repo = await errorOf(
      run(memberProfiles.upsert, {
        ownership: [{ repositoryId: foreignRepo, paths: [] }],
      })
    );
    expect(repo.code).toBe("not_found");
    const backup = await errorOf(
      run(memberProfiles.upsert, { backupUserId: "u_eve" })
    );
    expect(backup.code).toBe("invalid");
    const guestBackup = await errorOf(
      run(memberProfiles.upsert, { backupUserId: "u_gina" })
    );
    expect(guestBackup.code).toBe("invalid");
    const repoId = await insertRepo();
    const glob = await errorOf(
      run(memberProfiles.upsert, {
        ownership: [{ repositoryId: repoId, paths: ["../secrets"] }],
      })
    );
    expect(glob.code).toBe("invalid");
    expect(db.rows("memberProfiles")).toHaveLength(0);
  });

  test("null clears an optional field", async () => {
    await run(memberProfiles.upsert, {
      backupUserId: "u_omar",
      timezone: "Europe/Paris",
    });
    await run(memberProfiles.upsert, { backupUserId: null });
    const row = profileOf("u_sara");
    expect(row?.backupUserId).toBeUndefined();
    expect(row?.timezone).toBe("Europe/Paris");
  });
});

describe("reading", () => {
  test("an away whose date has passed shows as available", async () => {
    await run(memberProfiles.upsert, {
      availability: "away",
      awayUntil: NOW - 1000,
    });
    const view = await run<View & { availability: string }>(
      memberProfiles.get,
      { now: NOW }
    );
    expect(view).toMatchObject({
      availability: "available",
      away: false,
      effectiveCapacity: 10,
    });
    expect("awayUntil" in view).toBe(false);
  });

  test("another workspace can't read a profile or list members", async () => {
    await run(memberProfiles.upsert, { areas: ["billing"] });
    viewer = EVE;
    expect(
      await run(memberProfiles.get, { userId: "u_sara", now: NOW })
    ).toBeNull();
    const list = await run<{ members: View[] }>(memberProfiles.list, {
      now: NOW,
    });
    expect(list.members.map((member) => member.userId)).toEqual(["u_eve"]);
    viewer = null;
    expect(await run(memberProfiles.list, { now: NOW })).toBeNull();
  });

  test("load counts open assigned threads by priority; away until is judged at now", async () => {
    await run(memberProfiles.upsert, { awayUntil: NOW + 1000 });
    const thread = (status: string, priority: string) => ({
      organizationId: ORG,
      number: 1,
      title: "x",
      status,
      priority,
      attention: "none",
      source: { kind: "manual", label: "Manual" },
      budgetLimitUsd: 10,
      costUsd: 0,
      orchestrator: { running: false, pendingWakes: 0 },
      createdAt: 1,
      updatedAt: 1,
      assigneeUserId: "u_sara",
    });
    await db.insert("threads", thread("progress", "high"));
    await db.insert("threads", thread("todo", "low"));
    await db.insert("threads", thread("backlog", "urgent"));
    await db.insert("threads", thread("done", "urgent"));
    const now = await run<View>(memberProfiles.get, { now: NOW });
    expect(now).toMatchObject({ load: 5, away: true, effectiveCapacity: 0 });
    const later = await run<View>(memberProfiles.get, { now: NOW + 2000 });
    expect(later).toMatchObject({ away: false, loadText: "5/10" });
    const list = await run<{ members: View[] }>(memberProfiles.list, {
      now: NOW,
    });
    const gina = list.members.find((member) => member.userId === "u_gina");
    expect(gina).toMatchObject({ hasProfile: false, canEdit: false });
  });
});
