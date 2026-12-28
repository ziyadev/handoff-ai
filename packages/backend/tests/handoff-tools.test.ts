import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Handoff tool registry (docs/handoff-mcp-design.md, WP2): tools run through
// the same path as in production (tool.handler -> ctx.runQuery/runMutation
// of handoffTools/internals -> requireCapability -> code -> audit) against
// an in-memory db. Members and their permissions come from a stubbed Better
// Auth `memberAccess`, so capability checks are real.

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => {
    throw new ConvexError("No active workspace.");
  },
  requirePermission: () => {
    throw new ConvexError("No active workspace.");
  },
}));

process.env.INTEGRATIONS_ENC_KEY = btoa(
  String.fromCharCode(...new Uint8Array(32).fill(7))
);
process.env.CONVEX_SITE_URL = "http://127.0.0.1:3211";
process.env.SITE_URL = "http://localhost:4000";

const internals = await import("../convex/handoffTools/internals");
const auditLog = await import("../convex/auditLog");
const signalSources = await import("../convex/signalSources");
const { callHandoffTool } = await import("../convex/handoffTools/call");
const { requireTool } = await import("../convex/handoffTools/index");
const { effectiveApproval } = await import("../convex/handoffTools/define");
const { seedFullTeam } = await import("./fixtures/full-team");
const { roleRunFor } = await import("../convex/threadRoleOverrides");
const { decryptSecret } = await import("../convex/integrationCrypto");
const { permissionsFromCapabilities, CAPABILITY_IDS } = await import(
  "../convex/permissions"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  "handoffTools/internals": internals,
  auditLog,
  signalSources,
};

const ORG = "org_1";
const ADMIN = "user_admin";
const MEMBER = "user_member";

const ROLE_PERMISSIONS: Record<string, string> = {
  admin: JSON.stringify(permissionsFromCapabilities(CAPABILITY_IDS)),
  member: JSON.stringify(
    permissionsFromCapabilities(["thread:create", "thread:handoff"])
  ),
};
const MEMBERS: Record<string, { name: string; role: string }> = {
  [ADMIN]: { name: "Ada", role: "admin" },
  [MEMBER]: { name: "Max", role: "member" },
};

let db: FakeDb;
let inner: Record<string, unknown>;
let scheduled: string[];

const handlerOf = (name: string): Handler => {
  const cut = name.lastIndexOf(":");
  const registered = MODULES[name.slice(0, cut)]?.[name.slice(cut + 1)] as
    | { _handler?: Handler }
    | undefined;
  if (!registered?._handler) {
    throw new Error(`No handler for ${name}`);
  }
  return registered._handler;
};

/** Better Auth component and rate limiter stubs, by argument shape. */
const componentCall = (args: Record<string, unknown>): unknown => {
  if ("config" in args) {
    return { ok: true, retryAfter: 0 };
  }
  if (typeof args.userId === "string") {
    const member = MEMBERS[args.userId];
    if (!member || args.organizationId !== ORG) {
      return null;
    }
    return {
      memberId: `m_${args.userId}`,
      role: member.role,
      organization: { id: ORG, name: "Acme", slug: "acme", logo: null },
      dynamicRoles: [
        { role: member.role, permission: ROLE_PERMISSIONS[member.role] },
      ],
    };
  }
  return Object.entries(MEMBERS).map(([userId, member], index) => ({
    memberId: `m_${userId}`,
    userId,
    role: member.role,
    createdAt: index,
    name: member.name,
    email: `${userId}@acme.test`,
    image: null,
  }));
};

const route = (ref: unknown, args: Record<string, unknown>) => {
  let name: string | null = null;
  try {
    name = getFunctionName(ref as never);
  } catch {
    name = null;
  }
  if (name && Object.keys(MODULES).some((key) => name?.startsWith(`${key}:`))) {
    return handlerOf(name)(inner, args);
  }
  return Promise.resolve(componentCall(args));
};

const actionCtx = () => ({
  runQuery: route,
  runMutation: route,
  scheduler: inner.scheduler,
});

const user = (userId: string, scopes?: string[]) => ({
  kind: "user" as const,
  organizationId: ORG,
  userId,
  ...(scopes ? { scopes } : {}),
});

const call = (
  actor: unknown,
  name: string,
  input: unknown,
  mode: "apply" | "preview" = "apply",
  expectedRevision?: number
) =>
  callHandoffTool(actionCtx() as never, actor as never, name, input, {
    mode,
    expectedRevision,
  });

/** Snapshots (the fake db patches its row objects in place). */
const rows = (table: string) => structuredClone(db.rows(table));
const roleBySlug = (slug: string) =>
  rows("agentRoles").find((row) => row.slug === slug) as Record<
    string,
    unknown
  > & { _id: string; revision: number };

const insertRepo = () =>
  db.insert("repositories", {
    organizationId: ORG,
    installationId: "githubInstallations:0",
    githubRepoId: 1,
    owner: "acme",
    name: "web",
    fullName: "acme/web",
    defaultBranch: "main",
    private: true,
    htmlUrl: "https://github.com/acme/web",
    cloneUrl: "https://github.com/acme/web.git",
    addedAt: 1,
    updatedAt: 1,
    sandboxSize: "small",
  });

const insertThread = async () => {
  const lead = rows("orchestrators").find((row) => row.isLead);
  return await db.insert("threads", {
    organizationId: ORG,
    number: 12,
    title: "Fix login",
    status: "progress",
    attention: "none",
    source: { kind: "manual", label: "Manual" },
    leadOrchestratorId: lead?._id,
    costUsd: 0,
    orchestrator: { running: false, pendingWakes: 0 },
    humanUserIds: [],
    createdAt: 1,
    updatedAt: 1,
  });
};

beforeEach(async () => {
  db = new FakeDb();
  scheduled = [];
  inner = {
    db,
    runQuery: route,
    runMutation: route,
    scheduler: {
      runAfter: (_delay: number, ref: unknown) => {
        scheduled.push(getFunctionName(ref as never));
        return Promise.resolve("scheduled");
      },
    },
  };
  await seedFullTeam(inner as never, ORG, ADMIN);
});

describe("capabilities", () => {
  test("a member without agent:manage is denied and the denial is audited", async () => {
    const result = await call(user(MEMBER), "roles_create", {
      name: "Docs Writer",
      purpose: "Reviews PRs",
      firstJob: "Review the open PR",
      harness: "claude-code",
      model: "claude-sonnet-5-5",
    });
    expect(result).toMatchObject({ ok: false, code: "forbidden" });
    expect(rows("agentRoles").some((row) => row.name === "Docs Writer")).toBe(
      false
    );
    const audit = rows("auditLog");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ tool: "roles_create", outcome: "denied" });
  });

  test("a non-member can't even read", async () => {
    const result = await call(user("user_stranger"), "roles_list", {});
    expect(result).toMatchObject({ ok: false, code: "forbidden" });
  });

  test("a read-only token can read but not write", async () => {
    const read = await call(user(ADMIN, ["read"]), "roles_list", {});
    expect(read.ok).toBe(true);
    const write = await call(user(ADMIN, ["read"]), "roles_archive", {
      role: "fixer",
    });
    expect(write).toMatchObject({ ok: false, code: "forbidden" });
  });

  test("a session token is refused by admin tools", async () => {
    const result = await call(user(ADMIN, ["worker"]), "roles_list", {});
    expect(result).toMatchObject({ ok: false, code: "forbidden" });
  });

  test("bad input names the field and carries the schema", async () => {
    const result = await call(user(ADMIN), "roles_create", { name: "X" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("invalid");
      expect(result.error).toContain("harness");
      expect(result.error).toContain("Input schema");
    }
  });
});

describe("roles", () => {
  test("roles_create previews without writing, then creates", async () => {
    const input = {
      name: "Docs Writer",
      purpose: "Reviews PRs",
      firstJob: "Review the open PR",
      harness: "claude-code",
      model: "claude-sonnet-5-5",
    };
    const before = rows("agentRoles").length;
    const preview = await call(user(ADMIN), "roles_create", input, "preview");
    expect(preview).toMatchObject({
      ok: true,
      preview: { after: { name: "Docs Writer", harness: "claude-code" } },
    });
    expect(rows("agentRoles")).toHaveLength(before);
    const created = await call(user(ADMIN), "roles_create", input);
    expect(created).toMatchObject({
      ok: true,
      result: { slug: "docs-writer" },
    });
    expect(roleBySlug("docs-writer")).toMatchObject({
      createdBy: ADMIN,
      permission: "edit-code",
    });
    expect(rows("auditLog")[0]).toMatchObject({
      outcome: "ok",
      tool: "roles_create",
      actor: { kind: "user", userId: ADMIN },
    });
  });

  test("roles_create_many proposes a whole team in one preview, then creates it", async () => {
    const roles = [
      {
        name: "Poster Designer",
        purpose: "Designs posters",
        firstJob: "Design a poster",
        harness: "claude-code",
        model: "claude-sonnet-5-5",
      },
      {
        name: "Copywriter",
        purpose: "Writes copy",
        firstJob: "Write the copy",
        harness: "claude-code",
        model: "claude-sonnet-5-5",
      },
    ];
    const before = rows("agentRoles").length;
    const preview = await call(
      user(ADMIN),
      "roles_create_many",
      { roles },
      "preview"
    );
    expect(preview).toMatchObject({
      ok: true,
      preview: {
        target: { kind: "team_roles" },
        after: {
          roles: [{ name: "Poster Designer" }, { name: "Copywriter" }],
        },
      },
    });
    expect(rows("agentRoles")).toHaveLength(before);
    const created = await call(user(ADMIN), "roles_create_many", { roles });
    expect(created).toMatchObject({
      ok: true,
      result: {
        created: [
          { name: "Poster Designer", slug: "poster-designer" },
          { name: "Copywriter", slug: "copywriter" },
        ],
      },
    });
    expect(rows("agentRoles")).toHaveLength(before + 2);
  });

  test("roles_create_many refuses two roles with one name", async () => {
    const role = {
      name: "Twin",
      purpose: "Same",
      firstJob: "Do it",
      harness: "claude-code",
      model: "claude-sonnet-5-5",
    };
    const result = await call(user(ADMIN), "roles_create_many", {
      roles: [role, role],
    });
    expect(result).toMatchObject({ ok: false });
  });

  test("roles_create refuses a model the harness can't run", async () => {
    const result = await call(user(ADMIN), "roles_create", {
      name: "Docs Writer",
      purpose: "Reviews PRs",
      firstJob: "Review the open PR",
      harness: "claude-code",
      model: "gpt-6.2-sol",
    });
    expect(result).toMatchObject({ ok: false, code: "invalid" });
  });

  test("roles_update patches the workspace role and records the diff", async () => {
    const role = roleBySlug("investigator");
    const result = await call(user(ADMIN), "roles_update", {
      role: "investigator",
      model: "claude-opus-5-5",
    });
    expect(result).toMatchObject({
      ok: true,
      result: { revision: role.revision + 1 },
    });
    expect(roleBySlug("investigator")).toMatchObject({
      modelId: "claude-opus-5-5",
      updatedBy: ADMIN,
    });
    const [audit] = rows("auditLog");
    expect(audit?.before).toMatchObject({ model: "claude-sonnet-5-5" });
    expect(audit?.after).toMatchObject({
      model: "claude-opus-5-5",
    });
  });

  test("a new harness without a model falls back to one it can run", async () => {
    const preview = await call(
      user(ADMIN),
      "roles_update",
      { role: "investigator", harness: "cursor" },
      "preview"
    );
    expect(preview).toMatchObject({
      ok: true,
      preview: { after: { harness: "cursor", model: "default" } },
    });
  });

  test("an approval given on an older revision is refused", async () => {
    const preview = await call(
      user(ADMIN),
      "roles_update",
      { role: "investigator", purpose: "Finds root causes" },
      "preview"
    );
    const revision =
      preview.ok && "preview" in preview ? preview.preview.revision : -1;
    // Someone edits the role in the meantime.
    await call(user(ADMIN), "roles_update", {
      role: "investigator",
    });
    const result = await call(
      user(ADMIN),
      "roles_update",
      { role: "investigator", purpose: "Finds root causes" },
      "apply",
      revision
    );
    expect(result).toMatchObject({ ok: false, code: "conflict" });
    expect(roleBySlug("investigator").purpose).not.toBe("Finds root causes");
  });

  test("a thread override leaves the workspace role untouched", async () => {
    const threadId = await insertThread();
    const role = roleBySlug("investigator");
    const result = await call(user(MEMBER), "roles_set_thread_override", {
      thread: "HND-12",
      role: "investigator",
      model: "claude-opus-5-5",
    });
    expect(result).toMatchObject({
      ok: true,
      result: { harness: "claude-code", model: "claude-opus-5-5" },
    });
    expect(roleBySlug("investigator")).toMatchObject({
      modelId: "claude-sonnet-5-5",
      revision: role.revision,
    });
    const run = await roleRunFor(
      inner as never,
      threadId as never,
      roleBySlug("investigator") as never
    );
    expect(run).toEqual({
      harnessId: "claude-code",
      modelId: "claude-opus-5-5",
      overridden: true,
    });
    expect(
      rows("threadActivities").some((row) =>
        String(row.text).includes("in this thread")
      )
    ).toBe(true);
    await call(user(MEMBER), "roles_set_thread_override", {
      thread: "HND-12",
      role: "investigator",
      clear: true,
    });
    expect(rows("threadRoleOverrides")).toHaveLength(0);
  });

  test("roles_archive is destructive and always asks", () => {
    const tool = requireTool("roles_archive");
    expect(tool.annotations.destructiveHint).toBe(true);
    expect(tool.approval).toBe("always-ask");
  });
});

describe("repositories", () => {
  test("repos_set_role_access: add, then any", async () => {
    await insertRepo();
    const fixer = roleBySlug("fixer");
    const investigator = roleBySlug("investigator");
    const added = await call(user(ADMIN), "repos_set_role_access", {
      repo: "acme/web",
      mode: "add",
      roles: ["fixer", "investigator"],
    });
    expect(added).toMatchObject({
      ok: true,
      result: { allowedRoles: ["fixer", "investigator"] },
    });
    const [repo] = rows("repositories");
    expect(repo?.allowedRoleIds).toEqual([fixer._id, investigator._id]);
    expect(rows("auditLog")[0]).toMatchObject({
      summary: "Let fixer, investigator work on acme/web",
      before: { allowedRoles: "any" },
      after: { allowedRoles: ["fixer", "investigator"] },
    });
    await call(user(ADMIN), "repos_set_role_access", {
      repo: "web",
      mode: "any",
    });
    expect(rows("repositories")[0]?.allowedRoleIds).toBeUndefined();
  });

  test("an orchestrator writes only with a capable approver", async () => {
    await insertRepo();
    const threadId = await insertThread();
    const orchestrator = {
      kind: "orchestrator",
      organizationId: ORG,
      threadId,
    };
    const input = { repo: "acme/web", mode: "set", roles: ["fixer"] };

    const preview = await call(
      orchestrator,
      "repos_set_role_access",
      input,
      "preview"
    );
    expect(preview.ok).toBe(true);
    const unapproved = await call(orchestrator, "repos_set_role_access", input);
    expect(unapproved).toMatchObject({ ok: false, code: "forbidden" });
    const weakApprover = await call(
      { ...orchestrator, approvedBy: MEMBER },
      "repos_set_role_access",
      input
    );
    expect(weakApprover).toMatchObject({ ok: false, code: "forbidden" });
    expect(rows("repositories")[0]?.allowedRoleIds).toBeUndefined();

    const approved = await call(
      { ...orchestrator, approvedBy: ADMIN, approvalId: "act_1" },
      "repos_set_role_access",
      input
    );
    expect(approved.ok).toBe(true);
    expect(rows("repositories")[0]?.allowedRoleIds).toEqual([
      roleBySlug("fixer")._id,
    ]);
    const ok = rows("auditLog").find((row) => row.outcome === "ok");
    expect(ok?.actor).toMatchObject({
      kind: "orchestrator",
      userId: ADMIN,
      agentKey: "handoff",
      approvalId: "act_1",
    });
  });

  test("an autonomous orchestrator skips approval only for `approval` tools", async () => {
    await insertRepo();
    const threadId = await insertThread();
    const autonomous = {
      kind: "orchestrator",
      organizationId: ORG,
      threadId,
      autonomousWrite: true,
    };
    const access = await call(autonomous, "repos_set_role_access", {
      repo: "acme/web",
      mode: "set",
      roles: ["fixer"],
    });
    expect(access.ok).toBe(true);
    const archive = await call(autonomous, "roles_archive", { role: "fixer" });
    expect(archive).toMatchObject({ ok: false, code: "forbidden" });
  });
});

describe("orchestrators and rules", () => {
  test("orchestrators_update changes the charter; a more permissive default mode always asks", async () => {
    const result = await call(user(ADMIN), "orchestrators_update", {
      orchestrator: "lead",
      charter: "Keep the main branch green.",
    });
    expect(result.ok).toBe(true);
    const lead = rows("orchestrators").find((row) => row.isLead);
    expect(lead?.charter).toBe("Keep the main branch green.");

    const tool = requireTool("orchestrators_update");
    const up = await call(
      user(ADMIN),
      "orchestrators_update",
      {
        orchestrator: "lead",
        defaultPermissionMode: "bypassPermissions",
      },
      "preview"
    );
    if (!(up.ok && "preview" in up)) {
      throw new Error("expected a preview");
    }
    expect(effectiveApproval(tool, up.preview)).toBe("always-ask");
    // Seeded lead: Edit freely. Down to Plan only mode is a plain approval.
    expect(up.preview.before.defaultPermissionMode).toBe("acceptEdits");
    const down = await call(
      user(ADMIN),
      "orchestrators_update",
      { orchestrator: "lead", defaultPermissionMode: "plan" },
      "preview"
    );
    if (!(down.ok && "preview" in down)) {
      throw new Error("expected a preview");
    }
    expect(effectiveApproval(tool, down.preview)).toBe("approval");
    const applied = await call(user(ADMIN), "orchestrators_update", {
      orchestrator: "lead",
      defaultPermissionMode: "plan",
    });
    expect(applied.ok).toBe(true);
    expect(
      rows("orchestrators").find((row) => row.isLead)?.defaultPermissionMode
    ).toBe("plan");
  });

  test("rules_create inserts at a position and bumps the orchestrator", async () => {
    const lead = rows("orchestrators").find((row) => row.isLead);
    const before = rows("orchestratorRules").filter(
      (row) => row.orchestratorId === lead?._id
    ).length;
    const result = await call(user(ADMIN), "rules_create", {
      orchestrator: "lead",
      source: "sentry",
      condition: "Checkout errors in production",
      action: "open-thread",
      role: "fixer",
      position: 1,
    });
    expect(result.ok).toBe(true);
    const rules = rows("orchestratorRules")
      .filter((row) => row.orchestratorId === lead?._id)
      .sort((a, b) => Number(a.position) - Number(b.position));
    expect(rules).toHaveLength(before + 1);
    expect(rules[0]).toMatchObject({
      condition: "Checkout errors in production",
      assignRoleId: roleBySlug("fixer")._id,
      position: 0,
    });
    const after = rows("orchestrators").find((row) => row.isLead);
    expect(after?.revision).toBe(Number(lead?.revision) + 1);
  });

  test("rules_set_enabled and rules_delete by <slug>#<position>", async () => {
    await call(user(ADMIN), "rules_create", {
      orchestrator: "lead",
      source: "any",
      condition: "Everything",
      action: "notify",
      position: 1,
    });
    const off = await call(user(ADMIN), "rules_set_enabled", {
      rule: "handoff#1",
      enabled: false,
    });
    expect(off.ok).toBe(true);
    const first = () =>
      rows("orchestratorRules")
        .filter((row) => row.position === 0)
        .find((row) => row.condition === "Everything");
    expect(first()?.enabled).toBe(false);
    const deleted = await call(user(ADMIN), "rules_delete", {
      rule: "handoff#1",
    });
    expect(deleted.ok).toBe(true);
    expect(first()).toBeUndefined();
  });
});

describe("signal sources", () => {
  test("sources_create_webhook returns a reveal link, never the secret", async () => {
    const result = await call(user(ADMIN), "sources_create_webhook", {
      name: "Status page",
    });
    if (!(result.ok && "result" in result)) {
      throw new Error(`expected a result: ${JSON.stringify(result)}`);
    }
    const created = result.result as {
      id: string;
      revealUrl: string;
      url: string;
    };
    expect(created.url).toContain("/signals/in/");
    expect(created.revealUrl).toStartWith(
      "http://localhost:4000/signals/reveal?source="
    );
    const [secretRow] = rows("signalSourceSecrets");
    const secret = await decryptSecret(String(secretRow?.signingSecretEnc));
    expect(secret).toStartWith("whsec_");
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(JSON.stringify(rows("auditLog"))).not.toContain(secret);
    expect(secretRow?.revealTokenHash).toBeString();
    expect(Number(secretRow?.revealExpiresAt)).toBeGreaterThan(Date.now());
    expect(rows("auditLog").at(-1)).toMatchObject({
      tool: "sources_create_webhook",
      outcome: "ok",
    });
  });

  test("sources_create_webhook needs signal:manage", async () => {
    const result = await call(user(MEMBER), "sources_create_webhook", {
      name: "Status page",
    });
    expect(result).toMatchObject({ ok: false, code: "forbidden" });
    expect(rows("signalSources")).toHaveLength(0);
  });
});

describe("threads: assignee and priority (docs/plans/team-launch.md 2.6)", () => {
  const autonomous = (threadId: string) => ({
    kind: "orchestrator" as const,
    organizationId: ORG,
    threadId,
    autonomousWrite: true,
  });
  const threadByTitle = (title: string) =>
    rows("threads").find((row) => row.title === title) as Record<
      string,
      unknown
    >;

  test("a person's token can't set a priority on threads_create", async () => {
    const result = await call(user(MEMBER), "threads_create", {
      title: "Payments retry",
      priority: "urgent",
    });
    expect(result).toMatchObject({ ok: false, code: "invalid" });
    expect(threadByTitle("Payments retry")).toBeUndefined();
  });

  test("a person creates a thread with an assignee", async () => {
    const result = await call(user(ADMIN), "threads_create", {
      title: "Payments retry",
      assignee: "@max",
    });
    expect(result.ok).toBe(true);
    const created = threadByTitle("Payments retry");
    expect(created.assigneeUserId).toBe(MEMBER);
    expect(created.assignedBy).toBe(`user:${ADMIN}`);
    expect(created.priority).toBeUndefined();
  });

  test("an orchestrator splitting work sets priority, assignee and the split line", async () => {
    const parent = await insertThread();
    await db.patch("threads", parent, { priority: "high" });
    const result = await call(autonomous(parent), "threads_create", {
      title: "Billing half",
      brief: "Fix the invoice rounding.",
      assignee: "@max",
    });
    expect(result.ok).toBe(true);
    const created = threadByTitle("Billing half");
    expect(created.priority).toBe("high");
    expect(created.assigneeUserId).toBe(MEMBER);
    expect(created.assignedBy).toBe("handoff");
    const brief = rows("threadActivities").find(
      (row) => row.threadId === created._id && row.type === "message"
    );
    expect(brief?.body).toBe("Split from HND-12\n\nFix the invoice rounding.");
    const urgent = await call(autonomous(parent), "threads_create", {
      title: "Urgent half",
      priority: "urgent",
    });
    expect(urgent.ok).toBe(true);
    expect(threadByTitle("Urgent half").priority).toBe("urgent");
  });

  test("threads_assign: people reassign; an orchestrator can't override them", async () => {
    const threadId = await insertThread();
    const byPerson = await call(user(ADMIN), "threads_assign", {
      thread: "HND-12",
      assignee: "@max",
      reason: "knows the login flow",
    });
    expect(byPerson.ok).toBe(true);
    expect(
      rows("threads").find((row) => row._id === threadId)?.assigneeUserId
    ).toBe(MEMBER);
    const byAgent = await call(autonomous(threadId), "threads_assign", {
      thread: "HND-12",
      assignee: "@ada",
    });
    expect(byAgent).toMatchObject({ ok: false, code: "forbidden" });
    const unassign = await call(user(ADMIN), "threads_assign", {
      thread: "HND-12",
      assignee: null,
    });
    expect(unassign.ok).toBe(true);
    const agentNow = await call(autonomous(threadId), "threads_assign", {
      thread: "HND-12",
      assignee: "@ada",
    });
    expect(agentNow.ok).toBe(true);
    expect(
      rows("threads").find((row) => row._id === threadId)?.assigneeUserId
    ).toBe(ADMIN);
  });

  test("threads_assign refuses members of other workspaces", async () => {
    await insertThread();
    const result = await call(user(ADMIN), "threads_assign", {
      thread: "HND-12",
      assignee: "user_stranger",
    });
    expect(result).toMatchObject({ ok: false, code: "not_found" });
  });
});
