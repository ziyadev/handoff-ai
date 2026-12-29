import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// WP3 (docs/handoff-mcp-design.md): the orchestrator's Handoff meta-tools
// (handoff_search_tools / handoff_call), the `handoff` grant, the
// `workspace_change` approval that is applied automatically on yes, the
// per-thread update_role, decisions and model error mapping. Tools run
// through the real path (orchestratorTools -> orchestratorHandoff ->
// callHandoffTool -> internals) against an in-memory db with stubbed
// Better Auth members.

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => {
    throw new ConvexError("No active workspace.");
  },
  requirePermission: () => {
    throw new ConvexError("No active workspace.");
  },
}));

const internals = await import("../convex/handoffTools/internals");
const auditLog = await import("../convex/auditLog");
const threadOps = await import("../convex/threadOps");
const threads = await import("../convex/threads");
const orchestratorContext = await import("../convex/orchestratorContext");
const orchestratorHandoff = await import("../convex/orchestratorHandoff");
const { runTool, newTurnState } = await import("../convex/orchestratorTools");
const { seedFullTeam } = await import("./fixtures/full-team");
const { checkMcpGrants, handoffGrantFor } = await import("../convex/mcpGrants");
const { classifyModelError, modelErrorText, MODEL_ERROR_TEXT } = await import(
  "../convex/orchestratorAgent"
);
const { buildTurnState, buildOrchestratorProfile } = await import(
  "../convex/orchestratorPrompt"
);
const { changeRows } = await import("../convex/threadModel");
const { mcpLiveLabel } = await import("../convex/orchestratorMcp");
const { permissionsFromCapabilities, CAPABILITY_IDS } = await import(
  "../convex/permissions"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  "handoffTools/internals": internals,
  auditLog,
  threadOps,
  threads,
  orchestratorContext,
  orchestratorHandoff,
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
let scheduled: { name: string; args: unknown }[];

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

const rows = (table: string) => structuredClone(db.rows(table));
const roleBySlug = (slug: string) =>
  rows("agentRoles").find((row) => row.slug === slug) as Record<
    string,
    unknown
  > & { _id: string; harnessId: string; modelId: string };
const approvals = () =>
  rows("threadActivities").filter((row) => row.type === "approval");
const events = () =>
  rows("threadActivities").filter((row) => row.type === "event");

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

interface Grant {
  mode: "read" | "write" | "custom" | "off";
  tools: string[];
}

const scopeFor = (
  threadId: string,
  options: { autonomous?: boolean; grant?: Grant } = {}
) => ({
  threadId: threadId as never,
  selfKey: "handoff",
  turn: newTurnState(),
  describeState: () => Promise.resolve(""),
  handoff: {
    grant: options.grant ?? { mode: "write" as const, tools: [] },
    autonomous: options.autonomous ?? false,
    organizationId: ORG,
    threadKey: "HND-12",
  },
});

const tool = (
  scope: ReturnType<typeof scopeFor>,
  name: string,
  input: Record<string, unknown>
) =>
  runTool(name as never, actionCtx() as never, scope as never, input as never);

/** Answers the approval as `userId`, then runs the scheduled apply. */
const approveAndApply = async (activityId: string, userId: string) => {
  await handlerOf("threads:devResolveApproval")(inner, {
    organizationId: ORG,
    userId,
    activityId,
    approve: true,
  });
  const apply = scheduled.find(
    (job) => job.name === "orchestratorHandoff:applyApproved"
  );
  expect(apply).toBeDefined();
  await handlerOf("orchestratorHandoff:applyApproved")(
    actionCtx(),
    apply?.args
  );
};

beforeEach(async () => {
  db = new FakeDb();
  scheduled = [];
  inner = {
    db,
    runQuery: route,
    runMutation: route,
    scheduler: {
      runAfter: (_delay: number, ref: unknown, args: unknown) => {
        scheduled.push({ name: getFunctionName(ref as never), args });
        return Promise.resolve("scheduled");
      },
    },
  };
  await seedFullTeam(inner as never, ORG, ADMIN);
});

describe("handoff_search_tools / handoff_call", () => {
  test("search returns compact matches the grant allows", async () => {
    const threadId = await insertThread();
    const found = await tool(scopeFor(threadId), "handoff_search_tools", {
      query: "allow roles repository",
    });
    expect(found.ok).toBe(true);
    const { matches } = found as { matches: { name: string; input: string }[] };
    expect(matches[0]?.name).toBe("repos_set_role_access");
    expect(matches[0]?.input).toContain('"mode"');
    expect(matches.length).toBeLessThanOrEqual(5);

    const readOnly = await tool(
      scopeFor(threadId, { grant: { mode: "read", tools: [] } }),
      "handoff_search_tools",
      { area: "repos" }
    );
    const names = (readOnly as { matches: { name: string }[] }).matches.map(
      (match) => match.name
    );
    expect(names).toEqual(["repos_list", "repos_get"]);
  });

  test("reads run at once; unknown tools and grants are refused", async () => {
    await insertRepo();
    const threadId = await insertThread();
    const read = await tool(scopeFor(threadId), "handoff_call", {
      tool: "repos_list",
      input: {},
    });
    expect(read.ok).toBe(true);
    expect(JSON.stringify(read)).toContain("acme/web");

    const unknown = await tool(scopeFor(threadId), "handoff_call", {
      tool: "repos_delete_everything",
    });
    expect(unknown).toMatchObject({ ok: false });

    const specialist = scopeFor(threadId, {
      grant: { mode: "read", tools: [] },
    });
    const write = await tool(specialist, "handoff_call", {
      tool: "repos_set_role_access",
      input: { repo: "acme/web", mode: "add", roles: ["fixer"] },
    });
    expect(write.ok === false && write.error).toContain("read-only");

    const custom = scopeFor(threadId, {
      grant: { mode: "custom", tools: ["roles_list"] },
    });
    expect(
      (await tool(custom, "handoff_call", { tool: "roles_list" })).ok
    ).toBe(true);
    expect(
      (await tool(custom, "handoff_call", { tool: "repos_list" })).ok
    ).toBe(false);
    expect(approvals()).toHaveLength(0);
  });

  test("the grant defaults and validation", () => {
    expect(handoffGrantFor({ isLead: true })).toEqual({
      mode: "write",
      tools: [],
    });
    expect(handoffGrantFor({ isLead: false })).toEqual({
      mode: "read",
      tools: [],
    });
    const off = checkMcpGrants([
      { integrationId: "handoff", connectionScope: "workspace", mode: "off" },
    ]);
    expect(handoffGrantFor({ isLead: true, mcpGrants: off }).mode).toBe("off");
    expect(() =>
      checkMcpGrants([
        { integrationId: "github", connectionScope: "workspace", mode: "off" },
      ])
    ).toThrow(ConvexError);
  });
});

describe("workspace_change approvals", () => {
  test("an unapproved write files an approval with the diff, applied on yes", async () => {
    await insertRepo();
    const threadId = await insertThread();
    const scope = scopeFor(threadId);
    const result = await tool(scope, "handoff_call", {
      tool: "repos_set_role_access",
      input: { repo: "acme/web", mode: "set", roles: ["fixer"] },
    });
    expect(result).toMatchObject({ ok: true, approvalRequested: true });
    expect(rows("repositories")[0]?.allowedRoleIds).toBeUndefined();
    const [approval] = approvals();
    expect(approval).toMatchObject({
      state: "pending",
      question: "Let fixer work on acme/web?",
      purpose: {
        kind: "workspace_change",
        tool: "repos_set_role_access",
        capability: "integration:manage",
        revision: 1,
      },
      change: {
        target: { label: "acme/web" },
        before: { allowedRoles: "any" },
        after: { allowedRoles: ["fixer"] },
      },
    });
    expect(
      changeRows(approval?.change?.before, approval?.change?.after)
    ).toEqual([{ field: "allowedRoles", before: "any", after: "fixer" }]);

    // Asking again for the same change while it's pending is refused.
    const again = await tool(scopeFor(threadId), "handoff_call", {
      tool: "repos_set_role_access",
      input: { repo: "acme/web", mode: "set", roles: ["fixer"] },
    });
    expect(again.ok === false && again.error).toContain("already waiting");

    await approveAndApply(approval?._id as string, ADMIN);
    expect(rows("repositories")[0]?.allowedRoleIds).toEqual([
      roleBySlug("fixer")._id,
    ]);
    const audit = rows("auditLog").find((row) => row.outcome === "ok");
    expect(audit?.actor).toMatchObject({
      kind: "orchestrator",
      userId: ADMIN,
      approvalId: approval?._id,
    });
    expect(approvals()[0]?.consumedAt).toBeDefined();
    expect(events().at(-1)?.text).toBe(
      "let fixer work on acme/web (approved by Ada)"
    );
    const wake = rows("orchestratorEvents").at(-1);
    expect(wake?.text).toContain("approved and it was applied");
  });

  test("roles for one team fold into one approval; a yes posts the team card", async () => {
    const threadId = await insertThread();
    const role = (name: string) => ({
      name,
      purpose: `${name} for the launch`,
      firstJob: `Start the launch as ${name}`,
      harness: "claude-code",
      model: "claude-sonnet-5-5",
    });
    const scope = scopeFor(threadId);
    const first = await tool(scope, "handoff_call", {
      tool: "roles_create",
      input: role("Poster Designer"),
    });
    expect(first).toMatchObject({ ok: true, approvalRequested: true });
    // Same turn, same team: joins the pending card instead of a refusal.
    const second = await tool(scope, "handoff_call", {
      tool: "roles_create",
      input: role("Copywriter"),
    });
    expect(second).toMatchObject({ ok: true, merged: true });
    const third = await tool(scopeFor(threadId), "handoff_call", {
      tool: "roles_create",
      input: role("Scheduler"),
    });
    expect(third).toMatchObject({ ok: true, merged: true });
    const pending = approvals();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      state: "pending",
      purpose: { tool: "roles_create_many" },
    });
    expect(String(pending[0]?.question)).toContain("3 agents");

    await approveAndApply(pending[0]?._id as string, ADMIN);
    for (const slug of ["poster-designer", "copywriter", "scheduler"]) {
      expect(roleBySlug(slug)).toBeDefined();
    }
    const card = events().find((event) => event.kind === "team-created");
    expect(
      card?.team?.agents.map((agent: { slug: string }) => agent.slug)
    ).toEqual(["poster-designer", "copywriter", "scheduler"]);
    expect(card?.text).toContain("approved by Ada");
  });

  test("an autonomous team's new role still gets its card", async () => {
    const threadId = await insertThread();
    const result = await tool(
      scopeFor(threadId, { autonomous: true }),
      "handoff_call",
      {
        tool: "roles_create",
        input: {
          name: "Bookkeeper",
          purpose: "Keeps the books",
          firstJob: "Send this month's invoices",
          harness: "claude-code",
          model: "claude-sonnet-5-5",
        },
      }
    );
    expect(result).toMatchObject({ ok: true, applied: true });
    const card = events().find((event) => event.kind === "team-created");
    expect(card?.team?.agents).toEqual([
      { name: "Bookkeeper", slug: "bookkeeper", purpose: "Keeps the books" },
    ]);
    expect(card?.text).not.toContain("approved by");
  });

  test("an approver without the capability is refused; the change stays pending", async () => {
    await insertRepo();
    const threadId = await insertThread();
    await tool(scopeFor(threadId), "handoff_call", {
      tool: "repos_set_role_access",
      input: { repo: "acme/web", mode: "set", roles: ["fixer"] },
    });
    const [approval] = approvals();
    await expect(
      handlerOf("threads:devResolveApproval")(inner, {
        organizationId: ORG,
        userId: MEMBER,
        activityId: approval?._id,
        approve: true,
      })
    ).rejects.toThrow(ConvexError);
    expect(approvals()[0]?.state).toBe("pending");
    expect(scheduled.some((job) => job.name.includes("applyApproved"))).toBe(
      false
    );
  });

  test("a row that changed since the preview is a conflict: nothing changes", async () => {
    const repoId = await insertRepo();
    const threadId = await insertThread();
    await tool(scopeFor(threadId), "handoff_call", {
      tool: "repos_set_role_access",
      input: { repo: "acme/web", mode: "set", roles: ["fixer"] },
    });
    await db.patch("repositories", repoId, { updatedAt: 99 });
    await approveAndApply(approvals()[0]?._id as string, ADMIN);
    expect(rows("repositories")[0]?.allowedRoleIds).toBeUndefined();
    expect(events().at(-1)?.text).toContain("changed since it was approved");
    expect(rows("orchestratorEvents").at(-1)?.text).toContain(
      "nothing was applied"
    );
  });

  test("autonomous with a write grant applies `approval` tools, never always-ask", async () => {
    await insertRepo();
    const threadId = await insertThread();
    const scope = scopeFor(threadId, { autonomous: true });
    const applied = await tool(scope, "handoff_call", {
      tool: "repos_set_role_access",
      input: { repo: "acme/web", mode: "set", roles: ["fixer"] },
    });
    expect(applied).toMatchObject({ ok: true, applied: true });
    const archive = await tool(
      scopeFor(threadId, { autonomous: true }),
      "handoff_call",
      {
        tool: "roles_archive",
        input: { role: "fixer" },
      }
    );
    expect(archive).toMatchObject({ ok: true, approvalRequested: true });
    expect(roleBySlug("fixer").archivedAt).toBeUndefined();
  });
});

describe("update_role is a per-thread override", () => {
  test("it files an approval and, on yes, overrides this thread only", async () => {
    const threadId = await insertThread();
    const before = roleBySlug("fixer");
    const result = await tool(scopeFor(threadId), "update_role", {
      role: "fixer",
      harness: "claude-code",
      model: "claude-haiku-5-5",
    });
    expect(result).toMatchObject({ ok: true, approvalRequested: true });
    const [approval] = approvals();
    expect(approval?.purpose).toMatchObject({
      tool: "roles_set_thread_override",
      capability: "thread:handoff",
    });
    // A plain member may approve a thread-scoped change.
    await approveAndApply(approval?._id as string, MEMBER);
    const [override] = rows("threadRoleOverrides");
    expect(override).toMatchObject({
      threadId,
      roleId: before._id,
      modelId: "claude-haiku-5-5",
    });
    expect(roleBySlug("fixer").modelId).toBe(before.modelId);
  });

  test("autonomous applies it at once", async () => {
    const threadId = await insertThread();
    const result = await tool(
      scopeFor(threadId, { autonomous: true }),
      "update_role",
      {
        role: "fixer",
        harness: "claude-code",
        model: "claude-haiku-5-5",
      }
    );
    expect(result).toMatchObject({ ok: true, applied: true });
    expect(rows("threadRoleOverrides")).toHaveLength(1);
  });
});

describe("decisions", () => {
  test("note_decision stores one entry per key and the context lists it", async () => {
    const threadId = await insertThread();
    const scope = scopeFor(threadId);
    await tool(scope, "note_decision", {
      key: "ci_scope",
      text: "Pre-existing web:lint failures are out of scope.",
    });
    await tool(scope, "note_decision", {
      key: "ci_scope",
      text: "web:lint and web:typecheck failures are pre-existing (red on main); out of scope.",
    });
    const bad = await tool(scope, "note_decision", {
      key: "CI Scope!",
      text: "x",
    });
    expect(bad.ok).toBe(false);
    const thread = rows("threads")[0] as {
      decisions?: { key: string; text: string }[];
    };
    expect(thread.decisions).toHaveLength(1);
    expect(thread.decisions?.[0]?.text).toContain("web:typecheck");
    const state = buildTurnState({
      now: 0,
      thread: {
        key: "HND-12",
        title: "Fix login",
        status: "progress",
        attention: "none",
        sourceLabel: "Manual",
        permission: { mode: "acceptEdits", explicit: false },
      },
      lead: {
        key: "handoff",
        name: "Handoff",
        charter: "",
        scope: [],
      },
      roles: [],
      repositories: [],
      specialists: [],
      agents: [],
      people: [],
      timeline: [],
      decisions: [{ key: "ci_scope", text: "Out of scope.", byKey: "handoff" }],
    });
    expect(state).toContain("Decisions so far");
    expect(state).toContain("- ci_scope: Out of scope. (@handoff)");
  });

  test("the profile carries the workspace tools catalog", () => {
    const profile = buildOrchestratorProfile({
      now: 0,
      thread: {
        key: "HND-12",
        title: "x",
        status: "progress",
        attention: "none",
        sourceLabel: "Manual",
        permission: { mode: "acceptEdits", explicit: false },
      },
      lead: {
        key: "handoff",
        name: "Handoff",
        charter: "",
        scope: [],
      },
      roles: [],
      repositories: [],
      specialists: [],
      agents: [],
      people: [],
      timeline: [],
      handoffCatalog: orchestratorHandoff.handoffCatalog({
        mode: "write",
        tools: [],
      }),
    });
    expect(profile).toContain(
      "- repos: repos_list, repos_get, repos_set_role_access"
    );
    expect(orchestratorHandoff.handoffCatalog({ mode: "off", tools: [] })).toBe(
      ""
    );
  });
});

describe("model errors", () => {
  const apiError = (statusCode: number) =>
    Object.assign(new Error(`status ${statusCode}`), { statusCode });

  test("common failures map to one short sentence", () => {
    expect(classifyModelError(apiError(429))).toBe("rate_limit");
    expect(classifyModelError(apiError(401))).toBe("auth");
    expect(classifyModelError(apiError(402))).toBe("credits");
    expect(classifyModelError(apiError(503))).toBe("server");
    expect(
      classifyModelError({ lastError: apiError(429), message: "retries" })
    ).toBe("rate_limit");
    expect(
      classifyModelError(
        new Error(
          "http2 stream error: stream ID 5; INTERNAL_ERROR; received fr"
        )
      )
    ).toBe("network");
    expect(classifyModelError(new Error("Request timed out"))).toBe("timeout");
    expect(classifyModelError(new Error("weird"))).toBe("unknown");
    const text = modelErrorText(new Error("fetch failed: ECONNRESET 10.0.0.1"));
    expect(text).toBe(MODEL_ERROR_TEXT.network);
    expect(text).not.toContain("ECONNRESET");
  });

  test("a subscription's model, refusal and request errors aren't retried as provider errors", () => {
    expect(classifyModelError(apiError(404))).toBe("model_unavailable");
    expect(classifyModelError(apiError(451))).toBe("refused");
    expect(classifyModelError(apiError(400))).toBe("rejected");
    // The gateway's 529 "overloaded" arrives as 503: busy, retried.
    expect(classifyModelError(apiError(503))).toBe("server");
  });

  test("a rate limit that lifts in hours is a usage limit", () => {
    const limited = (retryAfter: string) =>
      Object.assign(apiError(429), {
        responseHeaders: { "retry-after": retryAfter },
      });
    expect(classifyModelError(limited("30"))).toBe("rate_limit");
    expect(classifyModelError(limited(String(3 * 60 * 60)))).toBe(
      "usage_limit"
    );
    expect(
      classifyModelError({ lastError: limited("7200"), message: "retries" })
    ).toBe("usage_limit");
  });
});

describe("MCP live labels", () => {
  test("a command runner shows its command; snake_case reads as words", () => {
    const posthog = {
      commands: true,
      integrationId: "posthog",
      name: "exec",
      providerName: "PostHog",
    };
    expect(
      mcpLiveLabel(posthog, {
        command: 'call execute-sql {"query":"SELECT 1"}',
      })
    ).toBe("Using PostHog · execute-sql");
    expect(mcpLiveLabel(posthog, { command: "search insight" })).toBe(
      "Using PostHog · search"
    );
    expect(
      mcpLiveLabel(
        {
          integrationId: "sentry",
          name: "search_errors",
          providerName: "Sentry",
        },
        {}
      )
    ).toBe("Using Sentry · search errors");
  });
});
