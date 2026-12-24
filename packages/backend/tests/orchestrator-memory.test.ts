import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Orchestrator memory and skills (memoryModel.ts, orchestratorMemory.ts,
// handoffTools/memory.ts, orchestratorReflection.ts): tools run through the
// registry path (handler -> internals -> requireCapability -> code -> audit)
// against an in-memory db with a stubbed Better Auth, like
// handoff-tools.test.ts; the prompt block, grant rule and reflection
// screening are pure.

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(null),
  requireActive: () => {
    throw new ConvexError("No active workspace.");
  },
  requirePermission: () => {
    throw new ConvexError("No active workspace.");
  },
}));

process.env.CONVEX_SITE_URL = "http://127.0.0.1:3211";
process.env.SITE_URL = "http://localhost:4000";

const internals = await import("../convex/handoffTools/internals");
const auditLog = await import("../convex/auditLog");
const orchestratorMemory = await import("../convex/orchestratorMemory");
const orchestratorReflection = await import("../convex/orchestratorReflection");
const { callHandoffTool } = await import("../convex/handoffTools/call");
const { ensureTeam } = await import("../convex/teamSeed");
const { handoffToolAllowed } = await import("../convex/mcpGrants");
const { requireTool } = await import("../convex/handoffTools/index");
const { buildMemoryBlock, MEMORY_BLOCK_MAX, SKILLS_INDEX_MAX, memoryKey } =
  await import("../convex/memoryModel");
const { buildMemorySection } = await import("../convex/orchestratorPrompt");
const { permissionsFromCapabilities, CAPABILITY_IDS } = await import(
  "../convex/permissions"
);

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const MODULES: Record<string, Record<string, unknown>> = {
  "handoffTools/internals": internals,
  auditLog,
  orchestratorMemory,
  orchestratorReflection,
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

const componentCall = (args: Record<string, unknown>): unknown => {
  if ("config" in args) {
    return { ok: true, retryAfter: 0 };
  }
  const member =
    typeof args.userId === "string" ? MEMBERS[args.userId] : undefined;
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
  mode: "apply" | "preview" = "apply"
) =>
  callHandoffTool(actionCtx() as never, actor as never, name, input, { mode });

const rows = (table: string) =>
  structuredClone(db.rows(table)) as (Record<string, unknown> & {
    _id: string;
  })[];

const orchestratorBySlug = (slug: string) =>
  rows("orchestrators").find((row) => row.slug === slug) as Record<
    string,
    unknown
  > & { _id: string; isLead: boolean };

const insertThread = async (fields: Record<string, unknown> = {}) => {
  const lead = rows("orchestrators").find((row) => row.isLead);
  return await db.insert("threads", {
    organizationId: ORG,
    number: 12,
    title: "Fix login redirect",
    status: "progress",
    attention: "none",
    source: { kind: "manual", label: "Manual" },
    leadOrchestratorId: lead?._id,
    budgetLimitUsd: 10,
    costUsd: 0,
    orchestrator: { running: false, pendingWakes: 0 },
    humanUserIds: [],
    createdAt: 1,
    updatedAt: 1,
    ...fields,
  });
};

const leadActor = (threadId: string) => ({
  kind: "orchestrator" as const,
  organizationId: ORG,
  threadId,
  agentKey: "handoff",
});

const SKILL = {
  kind: "skill",
  title: "Triage a Sentry alert",
  whenToUse: "A Sentry error signal opens a thread.",
  body: "1. Read the stack trace.\n2. Delegate a read-only investigation.\n3. Fix with a regression test.",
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
  await ensureTeam(inner as never, ORG, ADMIN);
});

describe("memory tools", () => {
  test("the orchestrator saves without approval, and the write is audited", async () => {
    const threadId = await insertThread();
    const result = await call(leadActor(threadId), "memory_save", {
      kind: "fact",
      title: "Dana wants draft PRs",
      body: "Open PRs as drafts until CI is green.",
    });
    expect(result.ok).toBe(true);
    const [entry] = rows("orchestratorMemories");
    expect(entry).toMatchObject({
      kind: "fact",
      key: "dana-wants-draft-prs",
      author: "orchestrator",
      createdBy: "agent:handoff",
      sourceThreadId: threadId,
      pinned: false,
      archived: false,
      revision: 1,
    });
    const audit = rows("auditLog");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      tool: "memory_save",
      outcome: "ok",
      actor: { kind: "orchestrator", agentKey: "handoff", threadId },
    });
    expect(requireTool("memory_save").approval).toBe("none");
  });

  test("saving a skill under the same name refines it", async () => {
    const threadId = await insertThread();
    await call(leadActor(threadId), "memory_save", SKILL);
    const again = await call(leadActor(threadId), "memory_save", {
      ...SKILL,
      body: `${SKILL.body}\n4. Open the PR as a draft.`,
    });
    expect(again).toMatchObject({
      ok: true,
      result: { created: false, revision: 2 },
    });
    const skills = rows("orchestratorMemories");
    expect(skills).toHaveLength(1);
    expect(String(skills[0]?.body)).toContain("4. Open the PR");
  });

  test("members need agent:manage to write; read-only tokens can't write", async () => {
    const denied = await call(user(MEMBER), "memory_save", {
      kind: "lesson",
      title: "Retry flaky e2e once",
      body: "The e2e job flakes on its first run.",
    });
    expect(denied).toMatchObject({ ok: false, code: "forbidden" });
    const readOnly = await call(user(ADMIN, ["read"]), "memory_save", {
      kind: "lesson",
      title: "Retry flaky e2e once",
      body: "The e2e job flakes on its first run.",
    });
    expect(readOnly).toMatchObject({ ok: false, code: "forbidden" });
    const ok = await call(user(ADMIN), "memory_save", {
      kind: "lesson",
      title: "Retry flaky e2e once",
      body: "The e2e job flakes on its first run.",
    });
    expect(ok.ok).toBe(true);
    expect(rows("orchestratorMemories")[0]).toMatchObject({
      author: "member",
      createdBy: `user:${ADMIN}`,
    });
    const listed = await call(user(MEMBER), "memory_list", {});
    expect(listed).toMatchObject({ ok: true });
  });

  test("a skill needs a when-to-use; oversized text is refused", async () => {
    const threadId = await insertThread();
    const noWhen = await call(leadActor(threadId), "memory_save", {
      kind: "skill",
      title: "Ship a hotfix",
      body: "1. Branch.",
    });
    expect(noWhen).toMatchObject({ ok: false, code: "invalid" });
    const tooLong = await call(leadActor(threadId), "memory_save", {
      kind: "fact",
      title: "Long",
      body: "x".repeat(2000),
    });
    expect(tooLong).toMatchObject({ ok: false, code: "invalid" });
    expect(rows("orchestratorMemories")).toHaveLength(0);
  });

  test("scopes: an orchestrator writes shared or its own, and sees only those", async () => {
    const threadId = await insertThread();
    // The default team is only the lead: add a specialist next to it.
    const {
      _id: _leadId,
      _creationTime: _created,
      ...lead
    } = rows("orchestrators")[0] as Record<string, unknown>;
    await db.insert("orchestrators", {
      ...lead,
      isLead: false,
      name: "Security",
      slug: "security",
    });
    const specialist = rows("orchestrators").find((row) => !row.isLead);
    expect(specialist).toBeDefined();
    const foreign = await call(leadActor(threadId), "memory_save", {
      kind: "fact",
      title: "Security owns auth",
      body: "Route auth changes to security.",
      orchestrator: String(specialist?.slug),
    });
    expect(foreign).toMatchObject({ ok: false, code: "forbidden" });

    // A member keeps one note to the specialist.
    await call(user(ADMIN), "memory_save", {
      kind: "fact",
      title: "Security owns auth",
      body: "Route auth changes to security.",
      orchestrator: String(specialist?.slug),
    });
    await call(user(ADMIN), "memory_save", {
      kind: "fact",
      title: "Main is protected",
      body: "Never push to main.",
    });
    const seen = await call(leadActor(threadId), "memory_list", {});
    const titles = (seen as { result: { entries: { title: string }[] } }).result
      .entries;
    expect(titles.map((entry) => entry.title)).toEqual(["Main is protected"]);
    const everyone = await call(user(ADMIN), "memory_list", {});
    expect(
      (everyone as { result: { entries: unknown[] } }).result.entries
    ).toHaveLength(2);
  });

  test("skill_get returns the steps and counts the load", async () => {
    const threadId = await insertThread();
    await call(leadActor(threadId), "memory_save", SKILL);
    const loaded = await call(leadActor(threadId), "skill_get", {
      skill: "triage a sentry alert",
    });
    expect(loaded).toMatchObject({
      ok: true,
      result: { name: "triage-a-sentry-alert", steps: SKILL.body },
    });
    expect(rows("orchestratorMemories")[0]).toMatchObject({ useCount: 1 });
    const missing = await call(leadActor(threadId), "skill_get", {
      skill: "deploy-on-friday",
    });
    expect(missing).toMatchObject({ ok: false, code: "not_found" });
  });

  test("update, archive (out of search) and restore", async () => {
    const threadId = await insertThread();
    await call(leadActor(threadId), "memory_save", {
      kind: "lesson",
      title: "Retry flaky e2e once",
      body: "The e2e job flakes.",
    });
    const updated = await call(leadActor(threadId), "memory_update", {
      memory: "retry-flaky-e2e-once",
      body: "The e2e job flakes on its first run; re-run once before calling CI red.",
      pinned: true,
    });
    expect(updated).toMatchObject({ ok: true, result: { revision: 2 } });
    const found = await call(leadActor(threadId), "memory_search", {
      query: "flaky e2e",
    });
    expect(
      (found as { result: { matches: unknown[] } }).result.matches
    ).toHaveLength(1);

    await call(leadActor(threadId), "memory_archive", {
      memory: "retry-flaky-e2e-once",
    });
    const gone = await call(leadActor(threadId), "memory_search", {
      query: "flaky e2e",
    });
    expect(
      (gone as { result: { matches: unknown[] } }).result.matches
    ).toHaveLength(0);
    const restored = await call(leadActor(threadId), "memory_archive", {
      memory: String(rows("orchestratorMemories")[0]?._id),
      restore: true,
    });
    expect(restored.ok).toBe(true);
    expect(rows("orchestratorMemories")[0]).toMatchObject({ archived: false });
    expect(rows("auditLog").map((row) => row.tool)).toEqual([
      "memory_save",
      "memory_update",
      "memory_archive",
      "memory_archive",
    ]);
  });

  test("a stale expectedRevision conflicts", async () => {
    await call(user(ADMIN), "memory_save", {
      kind: "fact",
      title: "Main is protected",
      body: "Never push to main.",
    });
    const stale = await call(user(ADMIN), "memory_update", {
      memory: "main-is-protected",
      body: "Never force-push to main.",
      expectedRevision: 7,
    });
    expect(stale).toMatchObject({ ok: false, code: "conflict" });
  });
});

describe("grants", () => {
  test("memory tools work under any grant but off", () => {
    const save = { area: "memory", kind: "write", name: "memory_save" };
    expect(handoffToolAllowed({ mode: "read", tools: [] }, save)).toBe(true);
    expect(handoffToolAllowed({ mode: "custom", tools: [] }, save)).toBe(true);
    expect(handoffToolAllowed({ mode: "off", tools: [] }, save)).toBe(false);
    expect(
      handoffToolAllowed(
        { mode: "read", tools: [] },
        { area: "roles", kind: "write", name: "roles_create" }
      )
    ).toBe(false);
  });
});

describe("prompt block", () => {
  const note = (index: number, pinned = false) => ({
    kind: "fact" as const,
    key: `fact-${index}`,
    title: `Fact ${index}`,
    body: `Something durable number ${index} `.repeat(8),
    pinned,
  });
  const skill = (index: number) => ({
    kind: "skill" as const,
    key: `skill-${index}`,
    title: `Skill ${index}`,
    whenToUse: `When situation ${index} happens `.repeat(4),
    body: "1. Step",
    pinned: false,
  });

  test("stays within its budget, pinned first, skills index capped", () => {
    const block = buildMemoryBlock({
      notes: [
        note(0, true),
        ...Array.from({ length: 60 }, (_, i) => note(i + 1)),
      ],
      skills: Array.from({ length: 60 }, (_, i) => skill(i)),
    });
    expect(block.length).toBeLessThanOrEqual(MEMORY_BLOCK_MAX);
    const lines = block.split("\n");
    expect(lines[1]).toStartWith("- [fact, pinned] Fact 0");
    const skillsAt = lines.findIndex((line) => line.startsWith("Skills"));
    expect(skillsAt).toBeGreaterThan(1);
    const skillChars = lines
      .slice(skillsAt + 1)
      .filter((line) => line.startsWith("- skill-"))
      .reduce((sum, line) => sum + line.length + 1, 0);
    expect(skillChars).toBeLessThanOrEqual(SKILLS_INDEX_MAX);
    expect(block).toContain("more skills");
    // The index names skills by key with their when-to-use, never the steps.
    expect(block).not.toContain("1. Step");
  });

  test("dedupes and is empty without entries", () => {
    expect(buildMemoryBlock({ notes: [], skills: [] })).toBe("");
    const block = buildMemoryBlock({ notes: [note(1), note(1)], skills: [] });
    expect(block.match(/Fact 1/gu)).toHaveLength(1);
  });

  test("the system prompt carries it only with a Handoff grant", () => {
    const base = { memory: { notes: [note(1)], skills: [skill(1)] } };
    const on = buildMemorySection({
      ...base,
      handoff: { mode: "write", tools: [] },
    } as never);
    expect(on).toContain("skill_get");
    expect(on).toContain("Fact 1");
    expect(
      buildMemorySection({
        ...base,
        handoff: { mode: "off", tools: [] },
      } as never)
    ).toBe("");
  });

  test("loadMemoryContext ranks pinned and relevant notes, hides other scopes", async () => {
    const threadId = await insertThread();
    await call(user(ADMIN), "memory_save", {
      kind: "fact",
      title: "Pinned rule",
      body: "Always say what is blocked.",
      pinned: true,
    });
    await call(user(ADMIN), "memory_save", {
      kind: "lesson",
      title: "Login redirect loops",
      body: "Check the cookie domain first.",
    });
    const specialist = rows("orchestrators").find((row) => !row.isLead);
    await call(user(ADMIN), "memory_save", {
      kind: "fact",
      title: "Specialist only",
      body: "Hidden from the lead.",
      orchestrator: String(specialist?.slug),
    });
    const lead = orchestratorBySlug(
      String(rows("orchestrators").find((row) => row.isLead)?.slug)
    );
    const context = await orchestratorMemory.loadMemoryContext(inner as never, {
      organizationId: ORG,
      orchestratorId: lead._id as never,
      queryText: "Fix login redirect",
    });
    expect(context.notes[0]?.title).toBe("Pinned rule");
    expect(context.notes[1]?.title).toBe("Login redirect loops");
    expect(
      context.notes.some((entry) => entry.title === "Specialist only")
    ).toBe(false);
    expect(threadId).toBeTruthy();
  });
});

describe("reflection", () => {
  const known = [
    {
      id: "m1",
      kind: "skill" as const,
      key: "triage-a-sentry-alert",
      title: "Triage a Sentry alert",
    },
    {
      id: "m2",
      kind: "fact" as const,
      key: "main-is-protected",
      title: "Main is protected",
    },
  ];

  test("parses the JSON answer, fenced or not, and drops junk", () => {
    const parsed = orchestratorReflection.parseReflection(
      '```json\n{"changes":[{"op":"add","kind":"fact","title":"A","body":"B"},{"op":"nope"}]}\n```'
    );
    expect(parsed).toEqual([
      { op: "add", kind: "fact", title: "A", body: "B" },
    ]);
    expect(orchestratorReflection.parseReflection("no json here")).toEqual([]);
  });

  test("screening turns duplicates into updates, drops unknown targets, caps the count", () => {
    const screened = orchestratorReflection.screenChanges(
      [
        {
          op: "add",
          kind: "skill",
          title: "Triage a sentry alert",
          body: "1. New",
          whenToUse: "Sentry",
        },
        { op: "update", target: "unknown", body: "x" },
        { op: "archive", target: "m2" },
        { op: "add", kind: "lesson", title: "Retry flaky e2e", body: "Once." },
        { op: "add", kind: "skill", title: "No when", body: "1." },
        { op: "add", kind: "fact", title: "Extra", body: "Over the cap." },
      ],
      known,
      { allowArchive: false, max: 2 }
    );
    expect(screened).toEqual([
      {
        op: "update",
        target: "m1",
        kind: "skill",
        body: "1. New",
        whenToUse: "Sentry",
      },
      {
        op: "add",
        kind: "lesson",
        title: "Retry flaky e2e",
        body: "Once.",
        whenToUse: undefined,
      },
    ]);
    const improve = orchestratorReflection.screenChanges(
      [{ op: "archive", target: "m2" }],
      known,
      { allowArchive: true, max: 6 }
    );
    expect(improve).toEqual([{ op: "archive", target: "m2", kind: "fact" }]);
  });

  test("a finished thread schedules one reflection; off or recent skips it", async () => {
    const threadId = await insertThread({ status: "done" });
    const thread = await db.get("threads", threadId);
    await orchestratorMemory.scheduleReflection(
      inner as never,
      thread as never
    );
    expect(scheduled).toEqual(["orchestratorReflection:reflect"]);
    await orchestratorMemory.scheduleReflection(
      inner as never,
      thread as never
    );
    expect(scheduled).toHaveLength(1);

    const lead = rows("orchestrators").find((row) => row.isLead);
    await db.patch("orchestrators", String(lead?._id), {
      learnFromThreads: false,
    });
    const other = await insertThread({ number: 13, status: "done" });
    await orchestratorMemory.scheduleReflection(
      inner as never,
      (await db.get("threads", other)) as never
    );
    expect(scheduled).toHaveLength(1);
  });

  test("applyReflection writes as the reflection, audits, records the changes and cost", async () => {
    const threadId = await insertThread({ status: "done" });
    await call(user(ADMIN), "memory_save", SKILL);
    const thread = await db.get("threads", threadId);
    await orchestratorMemory.scheduleReflection(
      inner as never,
      thread as never
    );
    const [reflection] = rows("orchestratorReflections");
    const skillId = String(rows("orchestratorMemories")[0]?._id);
    await handlerOf("orchestratorReflection:applyReflection")(inner, {
      reflectionId: reflection?._id,
      costUsd: 0.002,
      changes: [
        {
          op: "add",
          kind: "lesson",
          title: "Check cookie domain",
          body: "Login loops come from the cookie domain.",
        },
        { op: "update", target: skillId, body: `${SKILL.body}\n4. Draft PR.` },
      ],
    });
    const [after] = rows("orchestratorReflections");
    expect(after).toMatchObject({ outcome: "ok", costUsd: 0.002 });
    expect(
      ((after?.changes ?? []) as { op: string }[]).map((c) => c.op)
    ).toEqual(["add", "update"]);
    const lesson = rows("orchestratorMemories").find(
      (row) => row.key === memoryKey("Check cookie domain")
    );
    expect(lesson).toMatchObject({
      author: "reflection",
      sourceThreadId: threadId,
    });
    expect(
      rows("auditLog").filter((row) => row.tool === "memory_reflect")
    ).toHaveLength(2);
    expect((await db.get("threads", threadId))?.costUsd).toBeCloseTo(0.002);
    // A finished reflection isn't applied twice.
    await handlerOf("orchestratorReflection:applyReflection")(inner, {
      reflectionId: reflection?._id,
      costUsd: 0,
      changes: [{ op: "add", kind: "fact", title: "Twice", body: "No." }],
    });
    expect(
      rows("orchestratorMemories").some((row) => row.title === "Twice")
    ).toBe(false);
  });
});
