import { beforeEach, describe, expect, mock, test } from "bun:test";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Repositories and sandbox prep: the data layer decisions (workspace scoping,
// integration:manage on writes, role checks, secret rules, prep state machine,
// cleanup). Handlers run against the in-memory db with the workspace guards
// stubbed, like team.test.ts. GitHub and the runtime Worker are not called.

interface Viewer {
  organizationId: string;
  permissions: Record<string, string[]>;
  userId: string;
}

const ORG = "org_1";
const OTHER_ORG = "org_2";
const ADMIN: Viewer = {
  userId: "user_admin",
  organizationId: ORG,
  permissions: { integration: ["manage"] },
};
const MEMBER: Viewer = {
  userId: "user_member",
  organizationId: ORG,
  permissions: {},
};
const OUTSIDER: Viewer = {
  userId: "user_outsider",
  organizationId: OTHER_ORG,
  permissions: { integration: ["manage"] },
};

let viewer: Viewer | null = ADMIN;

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
  // Every export other modules import must exist: bun keeps this mock for
  // later test files in the same run.
  requireActive: () => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    return Promise.resolve(current);
  },
  requirePermission: (_ctx: unknown, wanted: Record<string, string[]>) => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    const allowed = Object.entries(wanted).every(([resource, actions]) =>
      actions.every((item) => current.permissions[resource]?.includes(item))
    );
    if (!allowed) {
      throw new ConvexError("You don't have permission to do that.");
    }
    return Promise.resolve(current);
  },
}));

const repositories = await import("../convex/repositories");
const repoPrep = await import("../convex/repoPrep");
const { parseRepoPrepEvent } = await import("../convex/repoPrepProtocol");
const { setupFingerprint } = await import("../convex/githubModel");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;

/** FakeDb plus `.unique()` and `.order()`, which the prep code uses. */
class PrepDb extends FakeDb {
  override query(table: string) {
    const base = super.query(table);
    return {
      withIndex: (...args: Parameters<typeof base.withIndex>) => {
        const range = base.withIndex(...args);
        const withUnique = {
          ...range,
          unique: async () => {
            const rows = await range.take(2);
            if (rows.length > 1) {
              throw new Error(`unique() matched several ${table} rows`);
            }
            return rows[0] ?? null;
          },
        };
        return {
          ...withUnique,
          order: (direction: "asc" | "desc") => ({
            take: async (n: number) => {
              const rows = await range.collect();
              return (direction === "desc" ? rows.reverse() : rows).slice(0, n);
            },
          }),
        };
      },
    };
  }
}

let db: FakeDb;
let scheduled: Array<{ args: unknown; delay: number }>;
let ctx: unknown;

const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

const message = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      return String(error.data);
    }
    throw error;
  }
  throw new Error("expected an error");
};

const SHA = "a".repeat(40);

interface Overview {
  repositories: Array<{
    _id: string;
    setup: {
      snapshot: { outdated: boolean } | null;
      state: string;
      step: string | null;
    };
  }>;
}

const seedRepository = async (organizationId = ORG) => {
  const installationId = await db.insert("githubInstallations", {
    organizationId,
    installationId: 42,
    accountLogin: "octo",
    accountType: "User",
    repositorySelection: "selected",
    connectedBy: ADMIN.userId,
    connectedAt: 1,
    updatedAt: 1,
  });
  return await db.insert("repositories", {
    organizationId,
    installationId,
    githubRepoId: 7,
    owner: "octo",
    name: "app",
    fullName: "octo/app",
    defaultBranch: "main",
    private: true,
    htmlUrl: "https://github.com/octo/app",
    cloneUrl: "https://github.com/octo/app.git",
    addedBy: ADMIN.userId,
    addedAt: 1,
    updatedAt: 1,
    sandboxSize: "medium",
  });
};

const setupOf = async (repositoryId: string) => {
  const overview = await run<Overview>(repositories.overview);
  const repo = overview.repositories.find((row) => row._id === repositoryId);
  if (!repo) {
    throw new Error("repository missing from overview");
  }
  return repo.setup;
};

const event = (
  repositoryId: string,
  prepId: string,
  fields: Record<string, unknown>
) => ({
  organizationId: ORG,
  userId: ADMIN.userId,
  repositoryId,
  prepId,
  ...fields,
});

beforeEach(() => {
  viewer = ADMIN;
  db = new PrepDb();
  scheduled = [];
  ctx = {
    db,
    scheduler: {
      runAfter: (delay: number, _ref: unknown, args: unknown) => {
        scheduled.push({ delay, args });
        return Promise.resolve("job");
      },
    },
  };
});

describe("repo-prep callback parsing", () => {
  test("accepts a full ready report", () => {
    expect(
      parseRepoPrepEvent({
        kind: "repo-prep",
        organizationId: ORG,
        userId: "u",
        repositoryId: "r",
        prepId: "p",
        status: "ready",
        commitSha: SHA,
        snapshotKey: "repo-snapshots/v1/org_1/r/p.tar.zst",
        sizeBytes: 1024,
        durationMs: 5000,
      })
    ).toMatchObject({ status: "ready", commitSha: SHA, sizeBytes: 1024 });
  });

  test("rejects unknown statuses and drops malformed fields", () => {
    expect(
      parseRepoPrepEvent({
        organizationId: ORG,
        userId: "u",
        repositoryId: "r",
        prepId: "p",
        status: "done",
      })
    ).toBeNull();
    const parsed = parseRepoPrepEvent({
      organizationId: ORG,
      userId: "u",
      repositoryId: "r",
      prepId: "p",
      status: "building",
      step: "compiling",
      commitSha: "not-a-sha",
      sizeBytes: -1,
    });
    expect(parsed).toEqual({
      organizationId: ORG,
      userId: "u",
      repositoryId: "r",
      prepId: "p",
      status: "building",
    });
  });

  test("clips long logs to their tail instead of rejecting", () => {
    const parsed = parseRepoPrepEvent({
      organizationId: ORG,
      userId: "u",
      repositoryId: "r",
      prepId: "p",
      status: "failed",
      logTail: `${"x".repeat(9000)}END`,
    });
    expect(parsed?.logTail?.length).toBe(8000);
    expect(parsed?.logTail?.endsWith("END")).toBe(true);
  });
});

describe("setup fingerprint", () => {
  const base = {
    defaultBranch: "main",
    installCommand: "bun install",
    sandboxSize: "medium",
    secrets: [
      { name: "A", updatedAt: 1 },
      { name: "B", updatedAt: 2 },
    ],
  };

  test("ignores secret order", () => {
    expect(setupFingerprint(base)).toBe(
      setupFingerprint({ ...base, secrets: [...base.secrets].reverse() })
    );
  });

  test("changes with the command, size, branch or a secret update", () => {
    const original = setupFingerprint(base);
    expect(setupFingerprint({ ...base, installCommand: "pnpm i" })).not.toBe(
      original
    );
    expect(setupFingerprint({ ...base, sandboxSize: "large" })).not.toBe(
      original
    );
    expect(setupFingerprint({ ...base, defaultBranch: "dev" })).not.toBe(
      original
    );
    expect(
      setupFingerprint({
        ...base,
        secrets: [{ name: "A", updatedAt: 3 }, base.secrets[1]],
      })
    ).not.toBe(original);
  });
});

describe("prep state machine", () => {
  test("building → steps → ready records the snapshot", async () => {
    const repositoryId = await seedRepository();
    expect((await setupOf(repositoryId)).state).toBe("needs-setup");

    await run(repoPrep.begin, {
      repositoryId,
      prepId: "p1",
      fingerprint: "f",
      userId: ADMIN.userId,
    });
    expect(scheduled).toHaveLength(1);
    expect(await setupOf(repositoryId)).toMatchObject({
      state: "building",
      step: "starting",
    });

    await run(
      repoPrep.applyEvent,
      event(repositoryId, "p1", { status: "building", step: "installing" })
    );
    expect((await setupOf(repositoryId)).step).toBe("installing");

    const repo = await db.get("repositories", repositoryId);
    const fingerprint = setupFingerprint({ ...(repo as never), secrets: [] });
    db.rows("repositoryPreps")[0].fingerprint = fingerprint;
    await run(
      repoPrep.applyEvent,
      event(repositoryId, "p1", {
        status: "ready",
        commitSha: SHA,
        snapshotKey: "k",
        sizeBytes: 10,
      })
    );
    expect(await setupOf(repositoryId)).toMatchObject({
      state: "ready",
      snapshot: { outdated: false },
    });
  });

  test("changing the setup marks the snapshot outdated", async () => {
    const repositoryId = await seedRepository();
    const repo = await db.get("repositories", repositoryId);
    await run(repoPrep.begin, {
      repositoryId,
      prepId: "p1",
      fingerprint: setupFingerprint({ ...(repo as never), secrets: [] }),
      userId: ADMIN.userId,
    });
    await run(
      repoPrep.applyEvent,
      event(repositoryId, "p1", {
        status: "ready",
        commitSha: SHA,
        snapshotKey: "k",
      })
    );
    await run(repositories.updateSettings, {
      repositoryId,
      installCommand: "bun install",
      testCommand: null,
      sandboxSize: "medium",
      allowedRoleIds: [],
    });
    expect(await setupOf(repositoryId)).toMatchObject({
      state: "outdated",
      snapshot: { outdated: true },
    });
  });

  test("refuses a second run while one is building", async () => {
    const repositoryId = await seedRepository();
    await run(repoPrep.begin, {
      repositoryId,
      prepId: "p1",
      fingerprint: "f",
      userId: ADMIN.userId,
    });
    expect(
      await message(
        run(repoPrep.begin, {
          repositoryId,
          prepId: "p2",
          fingerprint: "f",
          userId: ADMIN.userId,
        })
      )
    ).toBe("This repository is already being prepared.");
  });

  test("a failed rebuild keeps the last good snapshot", async () => {
    const repositoryId = await seedRepository();
    await run(repoPrep.begin, {
      repositoryId,
      prepId: "p1",
      fingerprint: "f",
      userId: ADMIN.userId,
    });
    await run(
      repoPrep.applyEvent,
      event(repositoryId, "p1", {
        status: "ready",
        commitSha: SHA,
        snapshotKey: "k1",
      })
    );
    await run(repoPrep.begin, {
      repositoryId,
      prepId: "p2",
      fingerprint: "f",
      userId: ADMIN.userId,
    });
    await run(
      repoPrep.applyEvent,
      event(repositoryId, "p2", {
        status: "failed",
        error: "Install command exited with code 1.",
      })
    );
    const setup = await setupOf(repositoryId);
    expect(setup.state).toBe("failed");
    expect(setup.snapshot).not.toBeNull();
    const repo = (await db.get("repositories", repositoryId)) as {
      snapshot: { snapshotKey: string };
    };
    expect(repo.snapshot.snapshotKey).toBe("k1");
  });

  test("ready without a snapshot is recorded as failed", async () => {
    const repositoryId = await seedRepository();
    await run(repoPrep.begin, {
      repositoryId,
      prepId: "p1",
      fingerprint: "f",
      userId: ADMIN.userId,
    });
    await run(
      repoPrep.applyEvent,
      event(repositoryId, "p1", { status: "ready" })
    );
    expect((await setupOf(repositoryId)).state).toBe("failed");
  });

  test("ignores events for finished runs and rejects foreign workspaces", async () => {
    const repositoryId = await seedRepository();
    await run(repoPrep.begin, {
      repositoryId,
      prepId: "p1",
      fingerprint: "f",
      userId: ADMIN.userId,
    });
    expect(
      await run(repoPrep.applyEvent, {
        ...event(repositoryId, "p1", { status: "failed" }),
        organizationId: OTHER_ORG,
      })
    ).toBe("not_found");
    expect(
      await run(
        repoPrep.applyEvent,
        event(repositoryId, "p1", { status: "cancelled" })
      )
    ).toBe("ok");
    expect(
      await run(
        repoPrep.applyEvent,
        event(repositoryId, "p1", {
          status: "ready",
          commitSha: SHA,
          snapshotKey: "k",
        })
      )
    ).toBe("ignored");
    expect(
      await run(
        repoPrep.applyEvent,
        event(repositoryId, "nope", { status: "failed" })
      )
    ).toBe("not_found");
  });
});

describe("repository writes", () => {
  test("members can read but not change settings", async () => {
    const repositoryId = await seedRepository();
    viewer = MEMBER;
    expect(
      (await run<Overview>(repositories.overview)).repositories
    ).toHaveLength(1);
    expect(
      await message(
        run(repositories.updateSettings, {
          repositoryId,
          installCommand: null,
          testCommand: null,
          sandboxSize: "small",
          allowedRoleIds: [],
        })
      )
    ).toBe("You don't have permission to do that.");
  });

  test("other workspaces can't see or touch the repository", async () => {
    const repositoryId = await seedRepository();
    viewer = OUTSIDER;
    expect(
      (await run<Overview>(repositories.overview)).repositories
    ).toHaveLength(0);
    expect(await message(run(repositories.remove, { repositoryId }))).toBe(
      "Repository not found."
    );
  });

  test("allowed roles must belong to the workspace and be active", async () => {
    const repositoryId = await seedRepository();
    const foreignRole = await db.insert("agentRoles", {
      organizationId: OTHER_ORG,
      name: "x",
    });
    const archivedRole = await db.insert("agentRoles", {
      organizationId: ORG,
      name: "y",
      archivedAt: 5,
    });
    const goodRole = await db.insert("agentRoles", {
      organizationId: ORG,
      name: "z",
    });
    const settings = {
      repositoryId,
      installCommand: null,
      testCommand: null,
      sandboxSize: "small",
    };
    const failures = await Promise.all(
      [foreignRole, archivedRole].map((roleId) =>
        message(
          run(repositories.updateSettings, {
            ...settings,
            allowedRoleIds: [roleId],
          })
        )
      )
    );
    expect(failures).toEqual([
      "One of the selected roles no longer exists.",
      "One of the selected roles no longer exists.",
    ]);
    await run(repositories.updateSettings, {
      ...settings,
      allowedRoleIds: [goodRole, goodRole],
    });
    const repo = (await db.get("repositories", repositoryId)) as {
      allowedRoleIds: string[];
    };
    expect(repo.allowedRoleIds).toEqual([goodRole]);
  });

  test("removing a repository deletes secrets and preps and schedules snapshot cleanup", async () => {
    const repositoryId = await seedRepository();
    await db.insert("repositorySecrets", {
      organizationId: ORG,
      repositoryId,
      name: "API_KEY",
      valueEnc: "v1:x:y",
      keyVersion: 1,
      updatedBy: ADMIN.userId,
      updatedAt: 1,
    });
    await run(repoPrep.begin, {
      repositoryId,
      prepId: "p1",
      fingerprint: "f",
      userId: ADMIN.userId,
    });
    scheduled = [];
    await run(repositories.remove, { repositoryId });
    expect(db.rows("repositories")).toHaveLength(0);
    expect(db.rows("repositorySecrets")).toHaveLength(0);
    expect(db.rows("repositoryPreps")).toHaveLength(0);
    expect(scheduled).toEqual([
      {
        delay: 0,
        args: { organizationId: ORG, userId: ADMIN.userId, repositoryId },
      },
    ]);
  });
});

describe("secret minimum permission", () => {
  const secretRow = (name: string) =>
    db.rows("repositorySecrets").find((row) => row.name === name) as
      | { minPermission?: string; valueEnc: string }
      | undefined;

  test("a new secret defaults to edit-code", async () => {
    const repositoryId = await seedRepository();
    await run(repositories.saveSecret, {
      repositoryId,
      name: "API_KEY",
      valueEnc: "v1:x:y",
    });
    expect(secretRow("API_KEY")?.minPermission).toBe("edit-code");
  });

  test("an update without the field keeps the stored value, with it replaces", async () => {
    const repositoryId = await seedRepository();
    await run(repositories.saveSecret, {
      repositoryId,
      name: "API_KEY",
      valueEnc: "v1:x:y",
      minPermission: "read-only",
    });
    await run(repositories.saveSecret, {
      repositoryId,
      name: "API_KEY",
      valueEnc: "v1:x:z",
    });
    expect(secretRow("API_KEY")).toMatchObject({
      minPermission: "read-only",
      valueEnc: "v1:x:z",
    });
    await run(repositories.saveSecret, {
      repositoryId,
      name: "API_KEY",
      valueEnc: "v1:x:z",
      minPermission: "open-prs",
    });
    expect(secretRow("API_KEY")?.minPermission).toBe("open-prs");
  });

  test("an older secret without the field stays unset on update", async () => {
    const repositoryId = await seedRepository();
    await db.insert("repositorySecrets", {
      organizationId: ORG,
      repositoryId,
      name: "OLD",
      valueEnc: "v1:a:b",
      keyVersion: 1,
      updatedBy: ADMIN.userId,
      updatedAt: 1,
    });
    await run(repositories.saveSecret, {
      repositoryId,
      name: "OLD",
      valueEnc: "v1:c:d",
    });
    expect(secretRow("OLD")?.minPermission).toBeUndefined();
  });

  test("the overview returns it, never the value", async () => {
    const repositoryId = await seedRepository();
    await run(repositories.saveSecret, {
      repositoryId,
      name: "API_KEY",
      valueEnc: "v1:x:y",
      minPermission: "read-only",
    });
    const overview = await run<{
      repositories: { secrets: Record<string, unknown>[] }[];
    }>(repositories.overview);
    const [secret] = overview.repositories[0]?.secrets ?? [];
    expect(secret).toMatchObject({
      name: "API_KEY",
      minPermission: "read-only",
    });
    expect(secret).not.toHaveProperty("valueEnc");
  });

  test("a member without the manage permission cannot set it", async () => {
    const repositoryId = await seedRepository();
    viewer = MEMBER;
    expect(
      await message(
        run(repositories.saveSecret, {
          repositoryId,
          name: "API_KEY",
          valueEnc: "v1:x:y",
          minPermission: "read-only",
        })
      )
    ).toBe("You don't have permission to do that.");
  });
});

describe("github installation", () => {
  test("installing the App activates GitHub signal sources waiting for it", async () => {
    const source = (organizationId: string) => ({
      organizationId,
      kind: "github",
      name: "GitHub",
      publicId: `pub_${organizationId}`,
      status: "needs-setup",
      setup: { mode: "app" },
      config: {},
      createdBy: ADMIN.userId,
    });
    const ours = await db.insert("signalSources", source(ORG));
    const theirs = await db.insert("signalSources", source(OTHER_ORG));
    await run(repositories.saveInstallation, {
      organizationId: ORG,
      userId: ADMIN.userId,
      installationId: 42,
      accountLogin: "octo",
      accountType: "User",
      repositorySelection: "selected",
    });
    const status = (id: string) =>
      db.rows("signalSources").find((row) => row._id === id)?.status;
    expect(status(ours)).toBe("active");
    expect(status(theirs)).toBe("needs-setup");
  });
});

describe("local folders (desktop app)", () => {
  const insertLocal = (path: string, folderName: string) =>
    run<{ alreadyAdded: boolean; repositoryId: string }>(
      repositories.insertLocalRepository,
      {
        organizationId: ORG,
        userId: ADMIN.userId,
        path,
        branch: "main",
        folderName,
        cloneUrl: `file://${path.startsWith("/") ? "" : "/"}${path}`,
      }
    );

  test("folder names become safe, unique `local/<name>` names", () => {
    expect(repositories.localRepoSlug("My App (v2)")).toBe("My-App-v2");
    expect(repositories.localRepoSlug("..")).toBe("repository");
    expect(repositories.localRepoSlug("café")).toBe("caf");
  });

  test("adds a folder once per path, with a unique name", async () => {
    const first = await insertLocal("/home/me/app", "app");
    const again = await insertLocal("/home/me/app", "app");
    const other = await insertLocal("/work/app", "app");
    expect(first.alreadyAdded).toBe(false);
    expect(again).toEqual({
      repositoryId: first.repositoryId,
      alreadyAdded: true,
    });
    const rows = db.rows("repositories");
    expect(rows.map((row) => row.fullName)).toEqual([
      "local/app",
      "local/app-2",
    ]);
    expect(other.alreadyAdded).toBe(false);
    expect(rows[0]).toMatchObject({
      kind: "local",
      localPath: "/home/me/app",
      owner: "local",
      cloneUrl: "file:///home/me/app",
    });
    expect(rows[0]?.installationId).toBeUndefined();
  });

  test("Windows paths match whatever their case", async () => {
    const first = await insertLocal("C:/Users/Me/App", "App");
    const again = await insertLocal("c:/users/me/app", "app");
    expect(again).toEqual({
      repositoryId: first.repositoryId,
      alreadyAdded: true,
    });
  });

  test("the overview shows the folder's path, with no GitHub ids", async () => {
    await seedRepository();
    const { repositoryId } = await insertLocal("/home/me/app", "app");
    const overview = await run<{
      repositories: Array<{
        _id: string;
        githubRepoId: number | null;
        installationId: string | null;
        kind: string;
        localPath: string | null;
      }>;
    }>(repositories.overview);
    const local = overview.repositories.find((row) => row._id === repositoryId);
    expect(local).toMatchObject({
      kind: "local",
      localPath: "/home/me/app",
      installationId: null,
      githubRepoId: null,
    });
    const github = overview.repositories.find(
      (row) => row._id !== repositoryId
    );
    expect(github).toMatchObject({ kind: "github", localPath: null });
  });

  test("sandbox prep needs no GitHub for a local folder", async () => {
    const { repositoryId } = await insertLocal("/home/me/app", "app");
    const target = await run<{ cloneUrl: string; git: unknown } | null>(
      repoPrep.loadTarget,
      { repositoryId, organizationId: ORG }
    );
    expect(target).toMatchObject({
      cloneUrl: "file:///home/me/app",
      git: null,
    });
  });

  test("pickLocalFolder is refused outside the desktop app", async () => {
    expect(await message(run(repositories.pickLocalFolder, {}))).toContain(
      "desktop app"
    );
  });

  test("openLocalFolder is refused outside the desktop app", async () => {
    expect(
      await message(
        run(repositories.openLocalFolder, { fullName: "local/app" })
      )
    ).toContain("desktop app");
  });

  test("addLocal is refused outside the desktop app", async () => {
    expect(
      await message(run(repositories.addLocal, { path: "/home/me/app" }))
    ).toContain("desktop app");
  });
});
