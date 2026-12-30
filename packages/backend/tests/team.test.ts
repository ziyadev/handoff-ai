import { beforeEach, describe, expect, mock, test } from "bun:test";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// Orchestrators, agent roles and routing rules (docs/team-data-model.md).
// Handlers run against an in-memory db; the workspace guards are replaced by
// a stub that reads `viewer` (who is signed in, in which workspace, with
// which permissions), so these tests cover what the team code decides:
// org scoping, `agent:manage` on writes, slugs, revisions, archive rules,
// seeding and cleanup.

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
  permissions: { agent: ["manage"] },
};
const MEMBER: Viewer = {
  userId: "user_member",
  organizationId: ORG,
  permissions: { thread: ["create"] },
};
const OUTSIDER: Viewer = {
  userId: "user_outsider",
  organizationId: OTHER_ORG,
  permissions: { agent: ["manage"] },
};
const MEMBERS: Record<string, string[]> = {
  [ORG]: [ADMIN.userId, MEMBER.userId],
  [OTHER_ORG]: [OUTSIDER.userId],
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

const orchestrators = await import("../convex/orchestrators");
const agentRoles = await import("../convex/agentRoles");
const { ensureTeam, refreshDesktopRoleText, seedMatchFor } = await import(
  "../convex/teamSeed"
);
const { DEFAULT_ASK_FIRST } = await import("../convex/askFirst");
const { seedFullTeam } = await import("./fixtures/full-team");
const { deleteWorkspaceTeam } = await import("../convex/teamCleanup");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

let db: FakeDb;
let ctx: unknown;

const makeCtx = (fakeDb: FakeDb) => ({
  db: fakeDb,
  scheduler: { runAfter: () => Promise.resolve("job") },
  // betterAuth memberAccess (on-call checks).
  runQuery: (_ref: unknown, args: { organizationId: string; userId: string }) =>
    Promise.resolve(
      MEMBERS[args.organizationId]?.includes(args.userId)
        ? { role: "member" }
        : null
    ),
  // rate limiter component: always allow.
  runMutation: () => Promise.resolve({ ok: true, retryAfter: 0 }),
});

const errorCode = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      const data = error.data as { code?: string } | string;
      return typeof data === "string" ? data : (data.code ?? "unknown");
    }
    throw error;
  }
  throw new Error("expected an error");
};

const rowsOf = (table: string, organizationId = ORG) =>
  db.rows(table).filter((row) => row.organizationId === organizationId);

interface View {
  _id: string;
  isLead: boolean;
  revision: number;
  roleCount: number;
  rules?: {
    _id: string;
    action: string;
    assignRoleId?: string;
    condition: string;
    routeToOrchestratorId?: string;
  }[];
  slug: string;
}
interface RoleView {
  _id: string;
  name: string;
  orchestratorId: string;
  revision: number;
  slug: string;
}

const bySlug = (slug: string) =>
  run<View | null>(orchestrators.getBySlug, { slug });
const roleBySlug = async (slug: string) =>
  (await run<RoleView[]>(agentRoles.list)).find((role) => role.slug === slug);

beforeEach(async () => {
  db = new FakeDb();
  ctx = makeCtx(db);
  viewer = ADMIN;
  await seedFullTeam(ctx as never, ORG, ADMIN.userId);
});

describe("seed", () => {
  test("a new workspace gets the lead, three Claude Agent roles and no rules", async () => {
    expect(await ensureTeam(ctx as never, OTHER_ORG, OUTSIDER.userId)).toBe(
      true
    );
    const orchestratorRows = rowsOf("orchestrators", OTHER_ORG);
    expect(orchestratorRows.map((row) => row.slug)).toEqual(["handoff"]);
    expect(orchestratorRows[0]?.isLead).toBe(true);
    const roles = rowsOf("agentRoles", OTHER_ORG);
    expect(roles.map((row) => row.slug)).toEqual([
      "investigator",
      "fixer",
      "reviewer",
    ]);
    for (const role of roles) {
      expect(role.harnessId).toBe("claude-code");
      expect(role.orchestratorId).toBe(orchestratorRows[0]?._id);
    }
    expect(rowsOf("orchestratorRules", OTHER_ORG)).toHaveLength(0);
    // Seeding again changes nothing.
    expect(await ensureTeam(ctx as never, OTHER_ORG)).toBe(false);
    expect(rowsOf("agentRoles", OTHER_ORG)).toHaveLength(3);
  });

  test("an existing workspace keeps its team exactly as it is", async () => {
    const tables = ["orchestrators", "agentRoles", "orchestratorRules"];
    const before = structuredClone(tables.map((table) => rowsOf(table)));
    expect(before.map((rows) => rows.length)).toEqual([4, 9, 17]);
    expect(await ensureTeam(ctx as never, ORG, ADMIN.userId)).toBe(false);
    viewer = MEMBER;
    await run(orchestrators.ensureDefaults);
    expect(tables.map((table) => rowsOf(table))).toEqual(before);
  });

  test("formerly seeded rules still get their match (migration)", () => {
    const matches = rowsOf("orchestratorRules").filter((row) => row.match);
    expect(matches).toHaveLength(3);
    for (const row of matches) {
      expect(
        seedMatchFor(row as unknown as { condition: string; source: string })
      ).toEqual(row.match as never);
    }
  });

  test("the lead is first, slugged handoff, with resolved rule targets", async () => {
    const list = await run<View[]>(orchestrators.list);
    expect(list.map((item) => item.slug)).toEqual([
      "handoff",
      "security",
      "release",
      "qa",
    ]);
    expect(list[0]?.isLead).toBe(true);
    expect(list[0]?.roleCount).toBe(5);
    const lead = await bySlug("handoff");
    const security = await bySlug("security");
    const handOff = lead?.rules?.find((rule) => rule.action === "hand-off");
    expect(handOff?.routeToOrchestratorId).toBe(security?._id);
    const investigator = await roleBySlug("investigator");
    expect(lead?.rules?.[0]?.assignRoleId).toBe(investigator?._id);
  });

  test("no role runs on the parked Codex harness", () => {
    const harnesses = new Set(rowsOf("agentRoles").map((row) => row.harnessId));
    expect(harnesses.has("codex")).toBe(false);
  });
});

/** Words that tie a guardrail to software work, never in a default. */
const DEV_WORDS =
  /\b(?:migrations?|production|prod|pull request|PR|GitHub|deploy|repo|database|logs)\b/iu;

describe("ask first", () => {
  test("seeded roles ask first about general things, with no old gates", async () => {
    await ensureTeam(ctx as never, OTHER_ORG, OUTSIDER.userId);
    for (const role of rowsOf("agentRoles", OTHER_ORG)) {
      expect(role.askFirst).toEqual([...DEFAULT_ASK_FIRST]);
      expect(role).not.toHaveProperty("approvals");
    }
    expect(DEFAULT_ASK_FIRST.join(" ")).not.toMatch(DEV_WORDS);
    const [lead] = rowsOf("orchestrators", OTHER_ORG);
    const escalations = lead?.escalations as {
      description: string;
      title: string;
    }[];
    for (const item of escalations) {
      expect(`${item.title} ${item.description}`).not.toMatch(DEV_WORDS);
    }
  });

  test("a role's list is trimmed, without blanks or repeats, and capped", async () => {
    const lead = await bySlug("handoff");
    const base = {
      orchestratorId: lead?._id,
      name: "Editor",
      purpose: "",
      instructions: "",
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      integrationIds: [],
      permission: "read-only",
    };
    const { id } = await run<{ id: string }>(agentRoles.create, {
      ...base,
      askFirst: ["  publishing a video ", "", "publishing a video", "buying"],
    });
    const row = db.rows("agentRoles").find((item) => item._id === id);
    expect(row?.askFirst).toEqual(["publishing a video", "buying"]);
    expect(
      await errorCode(
        run(agentRoles.create, {
          ...base,
          name: "Too many",
          askFirst: Array.from({ length: 11 }, (_, index) => `thing ${index}`),
        })
      )
    ).toBe("limit");
  });

  test("setting the list drops the old gates", async () => {
    const fixer = await roleBySlug("fixer");
    await db.patch("agentRoles", fixer?._id ?? "", {
      approvals: ["migrations"],
    });
    await run(agentRoles.update, {
      id: fixer?._id,
      expectedRevision: fixer?.revision,
      patch: { askFirst: ["spending money"] },
    });
    const row = db.rows("agentRoles").find((item) => item._id === fixer?._id);
    expect(row?.askFirst).toEqual(["spending money"]);
    expect(row).not.toHaveProperty("approvals");
  });

  test("the start-up refresh replaces old dev gates, keeping only a person's own", async () => {
    const lead = await bySlug("handoff");
    const legacy = (slug: string, fields: Record<string, unknown>) =>
      db.insert("agentRoles", {
        organizationId: OTHER_ORG,
        orchestratorId: lead?._id,
        slug,
        name: slug,
        purpose: "",
        instructions: "",
        revision: 1,
        ...fields,
      });
    const seeded = await legacy("investigator", {
      approvals: ["prod-queries"],
    });
    const seededFixer = await legacy("fixer", {
      approvals: ["migrations", "pr-ready"],
    });
    const edited = await legacy("reviewer", {
      approvals: ["migrations", "prod-queries"],
    });
    const custom = await legacy("writer", { approvals: ["pr-ready"] });
    const set = await legacy("editor", {
      approvals: ["migrations"],
      askFirst: [],
    });
    const orchestratorId = await db.insert("orchestrators", {
      organizationId: OTHER_ORG,
      slug: "old-lead",
      revision: 3,
      escalations: [
        {
          key: "e1",
          title: "Stuck on a question",
          description:
            "A worker asks something it can't answer from the repo, logs or docs.",
          enabled: true,
        },
        {
          key: "e4",
          title: "Risky change",
          description: "Anything touching our billing code.",
          enabled: true,
        },
        {
          key: "e5",
          title: "Production data",
          description:
            "A worker wants to write to production or run a query over 1M rows.",
          enabled: false,
        },
      ],
    });
    const rowOf = (table: string, id: string) =>
      db.rows(table).find((item) => item._id === id);

    await run(refreshDesktopRoleText);

    for (const id of [seeded, seededFixer, custom]) {
      expect(rowOf("agentRoles", id)?.askFirst).toEqual([...DEFAULT_ASK_FIRST]);
      expect(rowOf("agentRoles", id)).not.toHaveProperty("approvals");
    }
    expect(rowOf("agentRoles", edited)?.askFirst).toEqual([
      ...DEFAULT_ASK_FIRST,
      "changing a database's structure",
      "touching live production data",
    ]);
    // A list a person set is theirs: untouched.
    expect(rowOf("agentRoles", set)).toMatchObject({
      askFirst: [],
      approvals: ["migrations"],
      revision: 1,
    });
    const orchestrator = rowOf("orchestrators", orchestratorId);
    expect(orchestrator?.revision).toBe(4);
    expect(orchestrator?.escalations).toEqual([
      expect.objectContaining({ key: "e1", enabled: true }),
      // Edited by a person: kept as written.
      {
        key: "e4",
        title: "Risky change",
        description: "Anything touching our billing code.",
        enabled: true,
      },
      expect.objectContaining({
        key: "e5",
        title: "Money or outside contact",
        enabled: false,
      }),
    ]);
    const reworded = orchestrator?.escalations as { description: string }[];
    expect(reworded[0]?.description).not.toMatch(DEV_WORDS);

    // Idempotent: nothing left to change.
    const again = await run<{ updated: number }>(refreshDesktopRoleText);
    expect(again.updated).toBe(0);
  });
});

describe("default roles worded for a business", () => {
  test("the start-up refresh rewords only untouched old coding defaults", async () => {
    const lead = await bySlug("handoff");
    const oldReviewer = {
      purpose:
        "Reviews agent and human PRs for correctness, risk and missing tests.",
      instructions:
        "Review the diff against the original request (it is in your prompt). Flag behaviour changes, missing tests, risky migrations and changes outside the request, each finding with `path:line`. When a pull request exists, post the review with submit_review; you can't approve on GitHub. Do not change code.",
    };
    const insert = (slug: string, fields: Record<string, unknown>) =>
      db.insert("agentRoles", {
        organizationId: OTHER_ORG,
        orchestratorId: lead?._id,
        slug,
        revision: 1,
        askFirst: [],
        ...fields,
      });
    const untouched = await insert("investigator", {
      name: "Investigator",
      purpose:
        "Finds the root cause of an error or regression and writes up the evidence.",
      instructions:
        "Reproduce the problem before proposing a cause. Read the code, the recent commits and any logs or error reports you can reach. Report: what broke, when it started, the change that caused it and how confident you are. Do not change code.",
    });
    const renamed = await insert("reviewer", { name: "Sam", ...oldReviewer });
    const edited = await insert("fixer", {
      name: "Fixer",
      purpose: "Fixes our checkout.",
      instructions: "Only touch the checkout code.",
    });
    const rowOf = (id: string) =>
      db.rows("agentRoles").find((item) => item._id === id);

    await run(refreshDesktopRoleText);

    expect(rowOf(untouched)).toMatchObject({
      name: "Researcher",
      firstJob: "Compare my prices with three competitors",
      revision: 2,
    });
    expect(rowOf(untouched)?.purpose).toContain("why sales dipped");
    expect(rowOf(renamed)).toMatchObject({ name: "Sam", revision: 2 });
    expect(rowOf(renamed)?.purpose).toContain("before it goes out");
    expect(rowOf(edited)).toMatchObject({
      name: "Fixer",
      purpose: "Fixes our checkout.",
      revision: 1,
    });
  });
});

describe("write limits", () => {
  const createSecurity = () =>
    run(orchestrators.create, {
      name: "Security",
      icon: "shield",
      charter: "",
      scope: [],
      copyRoleIds: [],
    });

  test("team changes are throttled per person on the web, never on the desktop app", async () => {
    ctx = {
      ...makeCtx(db),
      // rate limiter component: spent.
      runMutation: () => Promise.resolve({ ok: false, retryAfter: 60_000 }),
    };
    expect(await errorCode(createSecurity())).toBe("rate_limited");
    const before = process.env.HANDOFF_DESKTOP;
    process.env.HANDOFF_DESKTOP = "1";
    try {
      // A company setting up five teams and twenty roles at once.
      await createSecurity();
      await createSecurity();
      expect(await bySlug("security-3")).not.toBeNull();
    } finally {
      if (before === undefined) {
        delete process.env.HANDOFF_DESKTOP;
      } else {
        process.env.HANDOFF_DESKTOP = before;
      }
    }
  });
});

describe("slugs", () => {
  test("orchestrator and role slugs stay unique per workspace", async () => {
    const first = await run<{ slug: string }>(orchestrators.create, {
      name: "Security",
      icon: "shield",
      charter: "",
      scope: [],
      copyRoleIds: [],
    });
    const second = await run<{ slug: string }>(orchestrators.create, {
      name: "Security",
      icon: "shield",
      charter: "",
      scope: [],
      copyRoleIds: [],
    });
    expect([first.slug, second.slug]).toEqual(["security-2", "security-3"]);
    const lead = await bySlug("handoff");
    const role = await run<{ slug: string }>(agentRoles.create, {
      orchestratorId: lead?._id,
      name: "Fixer",
      purpose: "",
      instructions: "",
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      integrationIds: ["github"],
      permission: "read-only",
      askFirst: [],
    });
    expect(role.slug).toBe("fixer-2");
  });

  test("copied roles get fresh slugs and the new team", async () => {
    const fixer = await roleBySlug("fixer");
    const created = await run<{ id: string; slug: string }>(
      orchestrators.create,
      {
        name: "Payments",
        icon: "wrench",
        charter: "Owns payments.",
        scope: ["Payments"],
        copyRoleIds: [fixer?._id, fixer?._id],
      }
    );
    const copies = (await run<RoleView[]>(agentRoles.list)).filter(
      (role) => role.orchestratorId === created.id
    );
    expect(copies.map((role) => role.slug)).toEqual(["builder"]);
    expect((await roleBySlug("fixer"))?.orchestratorId).not.toBe(created.id);
  });

  test("the lead icon is reserved", async () => {
    const code = await errorCode(
      run(orchestrators.create, {
        name: "Fake lead",
        icon: "logo",
        charter: "",
        scope: [],
        copyRoleIds: [],
      })
    );
    expect(code).toBe("invalid");
  });
});

describe("default permission mode", () => {
  test("only the lead has one; specialists can't set it", async () => {
    const lead = (await bySlug("handoff")) as unknown as View & {
      _id: string;
      defaultPermissionMode?: string;
    };
    const qa = (await bySlug("qa")) as unknown as View & {
      _id: string;
      defaultPermissionMode?: string;
    };
    // Seeded: the lead has a mode, specialists have none (nothing reads it).
    expect(lead.defaultPermissionMode).toBe("acceptEdits");
    expect(qa.defaultPermissionMode).toBeUndefined();
    expect(
      await errorCode(
        run(orchestrators.update, {
          id: qa._id,
          expectedRevision: qa.revision,
          patch: { defaultPermissionMode: "bypassPermissions" },
        })
      )
    ).toBe("invalid");
    await run(orchestrators.update, {
      id: lead._id,
      expectedRevision: lead.revision,
      patch: { defaultPermissionMode: "plan" },
    });
    expect(
      (
        (await bySlug("handoff")) as unknown as {
          defaultPermissionMode: string;
        }
      ).defaultPermissionMode
    ).toBe("plan");
  });
});

describe("revisions", () => {
  test("a stale expectedRevision is a conflict", async () => {
    const qa = await bySlug("qa");
    const saved = await run<{ revision: number }>(orchestrators.update, {
      id: qa?._id,
      expectedRevision: qa?.revision,
      patch: { name: "Quality" },
    });
    expect(saved.revision).toBe((qa?.revision ?? 0) + 1);
    const code = await errorCode(
      run(orchestrators.update, {
        id: qa?._id,
        expectedRevision: qa?.revision,
        patch: { name: "Stale" },
      })
    );
    expect(code).toBe("conflict");
    expect((await bySlug("qa")) as unknown as { name: string }).toMatchObject({
      name: "Quality",
    });

    const role = await roleBySlug("reviewer");
    await run(agentRoles.update, {
      id: role?._id,
      expectedRevision: role?.revision,
      patch: { purpose: "Reviews every PR" },
    });
    expect(
      await errorCode(
        run(agentRoles.update, {
          id: role?._id,
          expectedRevision: role?.revision,
          patch: { purpose: "Stale" },
        })
      )
    ).toBe("conflict");
  });

  test("rules are reconciled by id: kept, reordered, added, dropped", async () => {
    const release = await bySlug("release");
    const [first, second] = release?.rules ?? [];
    await run(orchestrators.update, {
      id: release?._id,
      expectedRevision: release?.revision,
      patch: {},
      rules: [
        { ...pickRule(second), id: second?._id },
        { ...pickRule(first), id: first?._id, enabled: false },
        {
          source: "any",
          condition: "New rule",
          action: "ignore",
          enabled: true,
        },
      ],
    });
    const after = await bySlug("release");
    expect(after?.rules?.map((rule) => rule.condition)).toEqual([
      second?.condition,
      first?.condition,
      "New rule",
    ]);
    expect(after?.rules?.[0]?._id).toBe(second?._id);
    expect(after?.revision).toBe((release?.revision ?? 0) + 1);
  });
});

const pickRule = (rule: Record<string, unknown> | undefined) => {
  const {
    source,
    condition,
    action,
    enabled,
    assignRoleId,
    routeToOrchestratorId,
  } = (rule ?? {}) as Record<string, unknown>;
  return {
    source,
    condition,
    action,
    enabled,
    assignRoleId,
    routeToOrchestratorId,
  };
};

describe("archive", () => {
  test("archiving a specialist moves its roles to the lead and drops rules to it", async () => {
    const lead = await bySlug("handoff");
    const security = await bySlug("security");
    await run(orchestrators.archive, { id: security?._id });

    expect(await bySlug("security")).toBeNull();
    const list = await run<View[]>(orchestrators.list);
    expect(list.map((item) => item.slug)).not.toContain("security");
    const vuln = await roleBySlug("vuln-scanner");
    const secret = await roleBySlug("secret-scanner");
    expect(vuln?.orchestratorId).toBe(lead?._id);
    expect(secret?.orchestratorId).toBe(lead?._id);
    const leadAfter = await bySlug("handoff");
    expect(leadAfter?.roleCount).toBe(7);
    expect(leadAfter?.rules?.some((rule) => rule.action === "hand-off")).toBe(
      false
    );
    expect(leadAfter?.revision).toBe((lead?.revision ?? 0) + 1);
    // Its own rules are gone too; the row stays (soft archive) with its slug.
    expect(
      rowsOf("orchestratorRules").filter(
        (row) => row.orchestratorId === security?._id
      )
    ).toHaveLength(0);
    expect(rowsOf("orchestrators")).toHaveLength(4);
    // An archived orchestrator can't be edited or archived again.
    expect(
      await errorCode(run(orchestrators.archive, { id: security?._id }))
    ).toBe("not_found");
  });

  test("the lead can't be archived", async () => {
    const lead = await bySlug("handoff");
    expect(await errorCode(run(orchestrators.archive, { id: lead?._id }))).toBe(
      "invalid"
    );
  });

  test("archiving a role clears it from rules", async () => {
    const investigator = await roleBySlug("investigator");
    await run(agentRoles.archive, { id: investigator?._id });
    expect(await roleBySlug("investigator")).toBeUndefined();
    const lead = await bySlug("handoff");
    expect(lead?.rules?.[0]?.assignRoleId).toBeUndefined();
    expect(lead?.rules).toHaveLength(7);
  });

  test("hand-off rules can't target the lead or an archived specialist", async () => {
    const lead = await bySlug("handoff");
    const qa = await bySlug("qa");
    const toLead = run(orchestrators.update, {
      id: qa?._id,
      expectedRevision: qa?.revision,
      patch: {},
      rules: [
        {
          source: "any",
          condition: "x",
          action: "hand-off",
          enabled: true,
          routeToOrchestratorId: lead?._id,
        },
      ],
    });
    expect(await errorCode(toLead)).toBe("invalid");
  });
});

describe("access", () => {
  test("a member can read but not write", async () => {
    viewer = MEMBER;
    expect(await run<View[]>(orchestrators.list)).toHaveLength(4);
    expect(await run<RoleView[]>(agentRoles.list)).toHaveLength(9);
    const qa = await bySlug("qa");
    const role = await roleBySlug("fixer");
    const attempts = [
      run(orchestrators.create, {
        name: "Mine",
        icon: "radar",
        charter: "",
        scope: [],
        copyRoleIds: [],
      }),
      run(orchestrators.update, {
        id: qa?._id,
        expectedRevision: qa?.revision,
        patch: { name: "Nope" },
      }),
      run(orchestrators.setStatus, { id: qa?._id, status: "paused" }),
      run(orchestrators.archive, { id: qa?._id }),
      run(agentRoles.update, {
        id: role?._id,
        expectedRevision: role?.revision,
        patch: { name: "Nope" },
      }),
      run(agentRoles.archive, { id: role?._id }),
    ];
    const codes = await Promise.all(attempts.map(errorCode));
    expect(new Set(codes)).toEqual(
      new Set(["You don't have permission to do that."])
    );
    expect((await bySlug("qa"))?.revision).toBe(qa?.revision);
  });

  test("another workspace can't read or write this team", async () => {
    const qa = await bySlug("qa");
    const role = await roleBySlug("fixer");
    viewer = OUTSIDER;
    expect(await run<View[]>(orchestrators.list)).toEqual([]);
    expect(await run<RoleView[]>(agentRoles.list)).toEqual([]);
    expect(await bySlug("qa")).toBeNull();
    expect(
      await errorCode(
        run(orchestrators.update, {
          id: qa?._id,
          expectedRevision: qa?.revision,
          patch: { name: "Mine" },
        })
      )
    ).toBe("not_found");
    expect(await errorCode(run(orchestrators.archive, { id: qa?._id }))).toBe(
      "not_found"
    );
    expect(await errorCode(run(agentRoles.archive, { id: role?._id }))).toBe(
      "not_found"
    );
    // Its own team can't reference ours either.
    await run(orchestrators.ensureDefaults);
    const [ownLead] = await run<View[]>(orchestrators.list);
    const intoTheirTeam = run(agentRoles.create, {
      orchestratorId: qa?._id,
      name: "Spy",
      purpose: "",
      instructions: "",
      harnessId: "cursor",
      modelId: "gpt-6.2-sol",
      integrationIds: [],
      permission: "read-only",
      askFirst: [],
    });
    expect(await errorCode(intoTheirTeam)).toBe("not_found");
    const copyTheirRole = run(orchestrators.create, {
      name: "Copycat",
      icon: "radar",
      charter: "",
      scope: [],
      copyRoleIds: [role?._id],
    });
    expect(await errorCode(copyTheirRole)).toBe("not_found");
    const ruleToTheirRole = run(orchestrators.update, {
      id: ownLead?._id,
      expectedRevision: ownLead?.revision,
      patch: {},
      rules: [
        {
          source: "any",
          condition: "x",
          action: "open-thread",
          enabled: true,
          assignRoleId: role?._id,
        },
      ],
    });
    expect(await errorCode(ruleToTheirRole)).toBe("not_found");
    const theirOnCall = run(orchestrators.update, {
      id: ownLead?._id,
      expectedRevision: ownLead?.revision,
      patch: { onCallUserId: ADMIN.userId },
    });
    expect(await errorCode(theirOnCall)).toBe("invalid");
  });

  test("signed out: empty reads, no writes", async () => {
    viewer = null;
    expect(await run<View[]>(orchestrators.list)).toEqual([]);
    expect(await bySlug("handoff")).toBeNull();
    expect(await errorCode(run(orchestrators.ensureDefaults))).toBe(
      "No active workspace."
    );
  });
});

describe("cleanup", () => {
  test("deleting a workspace removes its whole team, archived rows included", async () => {
    await seedFullTeam(ctx as never, OTHER_ORG, OUTSIDER.userId);
    const qa = await bySlug("qa");
    await run(orchestrators.archive, { id: qa?._id });
    for (const organizationId of [ORG, OTHER_ORG]) {
      // biome-ignore lint/performance/noAwaitInLoops: two rows.
      await db.insert("memberProfiles", {
        organizationId,
        userId: "user_member",
        areas: ["billing"],
        ownership: [],
        skills: [],
        capacity: 10,
        availability: "available",
        updatedAt: 1,
        updatedBy: "user_member",
      });
    }
    await deleteWorkspaceTeam(ctx as never, ORG);
    for (const table of [
      "orchestrators",
      "agentRoles",
      "orchestratorRules",
      "memberProfiles",
    ]) {
      expect(rowsOf(table)).toHaveLength(0);
      expect(rowsOf(table, OTHER_ORG).length).toBeGreaterThan(0);
    }
  });
});
