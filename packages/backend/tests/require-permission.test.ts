import { beforeEach, describe, expect, test } from "bun:test";
import { memoryAdapter } from "better-auth/adapters/memory";
import { betterAuth } from "better-auth/minimal";
import { bearer } from "better-auth/plugins/bearer";
import { organization } from "better-auth/plugins/organization";
import { ConvexError } from "convex/values";
import * as adapter from "../convex/betterAuth/adapter";
import * as component from "../convex/betterAuth/workspace";
import type { Capability, PermissionMap } from "../convex/permissions";
import {
  ac,
  CAPABILITIES,
  CAPABILITY_IDS,
  DEFAULT_ROLE_CAPABILITIES,
  DYNAMIC_ROLES,
  OWNER_ROLE,
  permissionsFromCapabilities,
  roles,
} from "../convex/permissions";
import * as workspaces from "../convex/workspaces";

// workspaces.requirePermission against the check it replaced: Better Auth's
// own `hasPermission` endpoint, run for real on the same rows (in-memory
// adapter, bearer session). The guard itself runs unmocked, through the real
// betterAuth component functions. Every case asserts both agree.

type Row = Record<string, unknown> & { _id: string };
type Tables = Record<
  "member" | "organization" | "organizationRole" | "session" | "user",
  Row[]
>;

const ORG = "organization:1";
const PERSONAL = "organization:2";
const USER = "user:1";
const SESSION = "session:1";
const DAY = 24 * 60 * 60 * 1000;

let tables: Tables;

const table = (name: string): Row[] => tables[name as keyof Tables] ?? [];

const componentDb = {
  normalizeId: (name: string, id: string) =>
    id.startsWith(`${name}:`) ? id : null,
  get: (...args: string[]) => {
    const id = args.at(-1) ?? "";
    return Promise.resolve(
      table(id.split(":")[0] ?? "").find((row) => row._id === id) ?? null
    );
  },
  query: (name: string) => ({
    withIndex: (_index: string, build: (q: unknown) => unknown) => {
      const wanted: [string, unknown][] = [];
      const builder = {
        eq: (field: string, value: unknown) => {
          wanted.push([field, value]);
          return builder;
        },
      };
      build(builder);
      const found = table(name).filter((row) =>
        wanted.every(([field, value]) => row[field] === value)
      );
      return {
        first: () => Promise.resolve(found[0] ?? null),
        take: (n: number) => Promise.resolve(found.slice(0, n)),
      };
    },
  }),
};

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const REFERENCE_PATH = Symbol.for("toReferencePath");
const MODULES: Record<string, Record<string, unknown>> = {
  adapter,
  workspace: component,
};

/** Runs a `components.betterAuth.<module>.<fn>` reference for real. */
const runComponent = async (ref: unknown, args: unknown) => {
  const path = String(Reflect.get(ref as object, REFERENCE_PATH));
  const [module = "", fn = ""] = path.split("/").slice(-2);
  const registered = MODULES[module]?.[fn] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No component function for ${path}`);
  }
  return await registered._handler({ db: componentDb }, args);
};

let identity: { sessionId: string; subject: string } | null;

const guard = async (wanted: PermissionMap): Promise<string> => {
  const ctx = {
    auth: { getUserIdentity: () => Promise.resolve(identity) },
    runQuery: runComponent,
  };
  try {
    await workspaces.requirePermission(ctx as never, wanted);
    return "allowed";
  } catch (error) {
    if (error instanceof ConvexError) {
      return String(error.data);
    }
    throw error;
  }
};

/** The previous guard's decision: Better Auth's endpoint with the session's token. */
const betterAuthAllows = async (
  wanted: PermissionMap,
  organizationId = ORG
): Promise<boolean> => {
  const toRow = ({ _id, ...row }: Row) => ({
    ...row,
    id: _id,
    ...(typeof row.expiresAt === "number"
      ? { expiresAt: new Date(row.expiresAt) }
      : {}),
  });
  const db = Object.fromEntries(
    ["account", "invitation", "verification", ...Object.keys(tables)].map(
      (name) => [name, table(name).map(toRow)]
    )
  );
  const auth = betterAuth({
    baseURL: "http://localhost:3000",
    secret: "a-test-secret-that-is-long-enough-to-use",
    database: memoryAdapter(db),
    logger: { disabled: true },
    plugins: [
      bearer(),
      organization({
        ac,
        roles,
        creatorRole: OWNER_ROLE,
        dynamicAccessControl: { enabled: true },
      }),
    ],
  });
  const token = tables.session.find((row) => row._id === identity?.sessionId)
    ?.token as string | undefined;
  try {
    const result = await auth.api.hasPermission({
      headers: new Headers(token ? { authorization: `Bearer ${token}` } : {}),
      body: { organizationId, permissions: wanted as never },
    });
    return result.success;
  } catch {
    return false;
  }
};

const setRole = (role: string) => {
  const [member] = tables.member;
  if (member) {
    member.role = role;
  }
};

const setPermission = (role: string, permission: string) => {
  const row = tables.organizationRole.find((item) => item.role === role);
  if (row) {
    row.permission = permission;
  }
};

const primary = (capability: Capability): PermissionMap => {
  const [resource = "", action = ""] = capability.split(":");
  return { [resource]: [action] };
};

const EXPIRED = "Your session has expired. Sign in again.";
const DENIED = "You don't have permission to do that.";
const NO_WORKSPACE = "No active workspace.";

beforeEach(() => {
  const now = Date.now();
  identity = { sessionId: SESSION, subject: USER };
  tables = {
    user: [
      { _id: USER, name: "Dana", email: "dana@example.com", createdAt: 1 },
    ],
    session: [
      {
        _id: SESSION,
        userId: USER,
        token: "session-token-of-dana-0123456789",
        expiresAt: now + 7 * DAY,
        createdAt: now,
        updatedAt: now,
        activeOrganizationId: ORG,
      },
    ],
    organization: [{ _id: ORG, name: "Acme", slug: "acme", createdAt: 1 }],
    member: [
      {
        _id: "member:1",
        organizationId: ORG,
        userId: USER,
        role: "admin",
        createdAt: 1,
      },
    ],
    organizationRole: DYNAMIC_ROLES.map((role, index) => ({
      _id: `organizationRole:${index + 1}`,
      organizationId: ORG,
      role,
      permission: JSON.stringify(
        permissionsFromCapabilities(DEFAULT_ROLE_CAPABILITIES[role])
      ),
      createdAt: 1,
    })),
  };
});

describe("same decision as Better Auth's hasPermission", () => {
  for (const role of [OWNER_ROLE, ...DYNAMIC_ROLES]) {
    for (const { id, grants } of CAPABILITIES) {
      test(`${role} x ${id}`, async () => {
        setRole(role);
        const expected =
          role === OWNER_ROLE ||
          DEFAULT_ROLE_CAPABILITIES[
            role as (typeof DYNAMIC_ROLES)[number]
          ].includes(id);
        for (const wanted of [primary(id), grants]) {
          // biome-ignore lint/performance/noAwaitInLoops: two small checks.
          expect(await betterAuthAllows(wanted)).toBe(expected);
          expect(await guard(wanted)).toBe(expected ? "allowed" : DENIED);
        }
      });
    }
  }

  test("several statements, unusual roles and odd requests", async () => {
    const both = { thread: ["create"], agent: ["manage"] };
    const cases: [string, PermissionMap][] = [
      ["admin", both],
      ["member", both],
      ["member", { thread: ["create", "handoff"] }],
      ["guest", { thread: ["create", "handoff"] }],
      ["guest, member", { thread: ["handoff"] }],
      ["member,owner", both],
      ["nobody", { thread: ["create"] }],
      ["", { thread: ["create"] }],
      ["admin", {}],
      ["owner", {}],
      ["admin", { thread: [] }],
      ["owner", { thread: [] }],
      ["admin", { thread: ["delete"] }],
      ["owner", { nothing: ["here"] }],
    ];
    for (const [role, wanted] of cases) {
      setRole(role);
      // biome-ignore lint/performance/noAwaitInLoops: one shared set of rows.
      const expected = await betterAuthAllows(wanted);
      expect([role, wanted, await guard(wanted)]).toEqual([
        role,
        wanted,
        expected ? "allowed" : DENIED,
      ]);
    }
  });

  test("two roles that each grant half don't add up", async () => {
    setPermission("member", JSON.stringify({ thread: ["handoff"] }));
    setPermission("guest", JSON.stringify({ agent: ["manage"] }));
    setRole("member,guest");
    const wanted = { thread: ["handoff"], agent: ["manage"] };
    expect(await betterAuthAllows(wanted)).toBe(false);
    expect(await guard(wanted)).toBe(DENIED);
  });

  test("a role with malformed permissions grants nothing", async () => {
    setRole("member");
    const wanted = { thread: ["create"] };
    for (const stored of [
      '{"thread":["create",5]}',
      '{"thread":"create"}',
      '{"thread":["create"],"agent":null}',
      "[]",
      "null",
      "{",
    ]) {
      setPermission("member", stored);
      // biome-ignore lint/performance/noAwaitInLoops: one shared set of rows.
      expect(await betterAuthAllows(wanted)).toBe(false);
      expect(await guard(wanted)).toBe(DENIED);
    }
  });
});

describe("refused from the very next call", () => {
  const wanted = { agent: ["manage"] };
  beforeEach(async () => {
    expect(await guard(wanted)).toBe("allowed");
    expect(await betterAuthAllows(wanted)).toBe(true);
  });

  test("an expired session, for every role and capability", async () => {
    const [session] = tables.session;
    if (session) {
      session.expiresAt = Date.now() - 1;
    }
    for (const role of [OWNER_ROLE, ...DYNAMIC_ROLES]) {
      setRole(role);
      for (const id of CAPABILITY_IDS) {
        // biome-ignore lint/performance/noAwaitInLoops: one shared set of rows.
        expect(await guard(primary(id))).toBe(EXPIRED);
      }
    }
    setRole(OWNER_ROLE);
    expect(await betterAuthAllows(wanted)).toBe(false);
  });

  test("a revoked session (its row is gone)", async () => {
    tables.session = [];
    expect(await betterAuthAllows(wanted)).toBe(false);
    expect(await guard(wanted)).toBe(NO_WORKSPACE);
  });

  test("a signed-out caller", async () => {
    identity = null;
    expect(await guard(wanted)).toBe(NO_WORKSPACE);
  });

  test("a deleted account whose session and membership rows remain", async () => {
    tables.user = [];
    expect(await betterAuthAllows(wanted)).toBe(false);
    expect(await guard(wanted)).toBe(EXPIRED);
  });

  test("a token whose user isn't the session's", async () => {
    tables.user.push({ _id: "user:2", name: "Sam", email: "sam@example.com" });
    identity = { sessionId: SESSION, subject: "user:2" };
    expect(await guard(wanted)).toBe(EXPIRED);
  });

  test("a removed member, with and without another workspace", async () => {
    tables.member = [];
    expect(await betterAuthAllows(wanted)).toBe(false);
    expect(await guard(wanted)).toBe(NO_WORKSPACE);
    // Falls back to their own workspace: the guard names that one, never the
    // workspace they were removed from.
    tables.organization.push({
      _id: PERSONAL,
      name: "Dana's",
      slug: "dana",
      metadata: '{"personal":true}',
      createdAt: 1,
    });
    tables.member.push({
      _id: "member:2",
      organizationId: PERSONAL,
      userId: USER,
      role: OWNER_ROLE,
      createdAt: 1,
    });
    const current = await workspaces.requirePermission(
      {
        auth: { getUserIdentity: () => Promise.resolve(identity) },
        runQuery: runComponent,
      } as never,
      wanted
    );
    expect(current.access.organization.id).toBe(PERSONAL);
    expect(await betterAuthAllows(wanted, ORG)).toBe(false);
  });

  test("a lowered role, and a capability taken from the role", async () => {
    setRole("member");
    expect(await betterAuthAllows(wanted)).toBe(false);
    expect(await guard(wanted)).toBe(DENIED);
    setRole("admin");
    expect(await guard(wanted)).toBe("allowed");
    setPermission(
      "admin",
      JSON.stringify(permissionsFromCapabilities(["thread:create"]))
    );
    expect(await betterAuthAllows(wanted)).toBe(false);
    expect(await guard(wanted)).toBe(DENIED);
  });
});
