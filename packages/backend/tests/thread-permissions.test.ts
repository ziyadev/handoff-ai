import { beforeEach, describe, expect, test } from "bun:test";
import type { PermissionMode } from "../convex/threadModel";
import type { GatedAction } from "../convex/threadPermissions";
import {
  approvalsOff,
  BYPASS_APPROVAL_REFUSAL,
  effectivePermissionMode,
  orchestratorDefaultMode,
  PERMISSION_MODE_INFO,
  PERMISSION_MODE_LABELS,
  PERMISSION_MODES,
  permissionGate,
  permissionModeForAutonomy,
  permissionModeRank,
  permissionModeRules,
  planModeRefusal,
  roleGateApplies,
  threadPermission,
  workerPermissionMode,
} from "../convex/threadPermissions";
import { FakeDb } from "./fake-db";

// Permission modes (threadPermissions.ts): one vocabulary for an
// orchestrator's default and a thread's override; the policy table every
// tool gate asks; the worker CLI mode; and the delegate / PR / worker-message
// / MCP gates reading the thread's effective mode (override, else the lead's
// default, whichever orchestrator acts).

const ACTIONS: GatedAction[] = [
  "delegate",
  "delegate_read_only",
  "message_worker",
  "message_read_only_worker",
  "pull_request",
  "merge",
  "mcp_write",
  "workspace_write",
];

const ACTION_MODES: PermissionMode[] = [
  "default",
  "acceptEdits",
  "plan",
  "bypassPermissions",
];

const decisions = (mode: PermissionMode, explicit = true) =>
  Object.fromEntries(
    ACTIONS.map((action) => [
      action,
      permissionGate({ mode, explicit }, action),
    ])
  );

describe("permissionGate", () => {
  test("Ask first: delegating and every change need an approval", () => {
    expect(decisions("default")).toEqual({
      delegate: "approval",
      delegate_read_only: "approval",
      message_worker: "allow",
      message_read_only_worker: "allow",
      pull_request: "approval",
      merge: "approval",
      mcp_write: "approval",
      workspace_write: "approval",
    });
  });

  test("Edit freely: delegate freely, changes need an approval", () => {
    expect(decisions("acceptEdits")).toEqual({
      delegate: "allow",
      delegate_read_only: "allow",
      message_worker: "allow",
      message_read_only_worker: "allow",
      pull_request: "approval",
      merge: "approval",
      mcp_write: "approval",
      workspace_write: "approval",
    });
  });

  test("Plan only mode: only read-only research runs", () => {
    expect(decisions("plan")).toEqual({
      delegate: "refuse",
      delegate_read_only: "allow",
      message_worker: "refuse",
      message_read_only_worker: "allow",
      pull_request: "refuse",
      merge: "refuse",
      mcp_write: "refuse",
      workspace_write: "refuse",
    });
    expect(planModeRefusal("merging")).toContain("switch the thread's");
  });

  test("Never ask mode set on the thread: nothing needs an approval", () => {
    for (const action of ACTIONS) {
      expect(
        permissionGate({ mode: "bypassPermissions", explicit: true }, action)
      ).toBe("allow");
    }
  });

  test("Bypass as the lead's default decides like an override", () => {
    // The picker shows the effective mode, so derived or explicit, every
    // mode decides the same (Bypass merges without an approval).
    for (const mode of ACTION_MODES) {
      expect(decisions(mode, false)).toEqual(decisions(mode));
    }
    expect(decisions("bypassPermissions", false).merge).toBe("allow");
    expect(
      roleGateApplies({ mode: "bypassPermissions", explicit: false })
    ).toBe(false);
    for (const mode of ["default", "acceptEdits", "plan"] as const) {
      expect(roleGateApplies({ mode, explicit: true })).toBe(true);
    }
  });
});

describe("Never ask mode sits on top of approval rules", () => {
  test("approvals are off only in Bypass, derived or explicit", () => {
    for (const explicit of [false, true]) {
      expect(approvalsOff({ mode: "bypassPermissions", explicit })).toBe(true);
      for (const mode of ["default", "acceptEdits", "plan"] as const) {
        expect(approvalsOff({ mode, explicit })).toBe(false);
      }
    }
    expect(BYPASS_APPROVAL_REFUSAL).toContain("approvals are off");
  });

  test("the Bypass rule lifts role gates, never asks before a PR and keeps the hard limits", () => {
    const rules = permissionModeRules({
      mode: "bypassPermissions",
      explicit: true,
    });
    expect(rules).toContain("migrations, prod-queries, pr-ready");
    expect(rules).toContain("Never ask before opening a PR");
    expect(rules.toLowerCase()).not.toContain("budget");
    expect(rules).toContain("read-only roles' scope");
    // The merge gate's asks survive Bypass (orchestratorMerge.ts).
    expect(rules).toContain("refused for every purpose except merge");
    expect(rules).toContain('purpose {kind: "merge", agent}');
    expect(rules).not.toContain("If CI blocks a merge, fix it");
    expect(rules).not.toContain("overrideCi");
  });
});

describe("mode resolution", () => {
  test("one vocabulary, ordered least to most permissive", () => {
    expect([...PERMISSION_MODES]).toEqual([
      "plan",
      "default",
      "acceptEdits",
      "bypassPermissions",
    ]);
    for (const mode of PERMISSION_MODES) {
      expect(PERMISSION_MODE_LABELS[mode]).toBe(
        PERMISSION_MODE_INFO[mode].label
      );
    }
    expect(permissionModeRank("plan")).toBeLessThan(
      permissionModeRank("bypassPermissions")
    );
  });

  test("without an override, the lead's default mode decides", () => {
    expect(effectivePermissionMode({}, { defaultPermissionMode: "plan" })).toBe(
      "plan"
    );
    expect(
      threadPermission({}, { defaultPermissionMode: "bypassPermissions" })
    ).toEqual({ mode: "bypassPermissions", explicit: false });
    expect(effectivePermissionMode({}, null)).toBe("acceptEdits");
  });

  test("the thread's override wins over the default", () => {
    expect(
      threadPermission(
        { permissionMode: "plan" },
        { defaultPermissionMode: "bypassPermissions" }
      )
    ).toEqual({ mode: "plan", explicit: true });
    expect(
      effectivePermissionMode(
        { permissionMode: "bypassPermissions" },
        { defaultPermissionMode: "default" }
      )
    ).toBe("bypassPermissions");
  });

  test("legacy autonomy reads as the mode it was enforced as", () => {
    expect(permissionModeForAutonomy("suggest")).toBe("default");
    expect(permissionModeForAutonomy("ask")).toBe("acceptEdits");
    expect(permissionModeForAutonomy("autonomous")).toBe("bypassPermissions");
    expect(orchestratorDefaultMode({ autonomy: "suggest" })).toBe("default");
    // The new field wins once set.
    expect(
      orchestratorDefaultMode({
        autonomy: "autonomous",
        defaultPermissionMode: "plan",
      })
    ).toBe("plan");
  });

  test("workers run in the CLI's plan mode only in Plan only mode", () => {
    expect(workerPermissionMode({ mode: "plan", explicit: false })).toBe(
      "plan"
    );
    for (const mode of [
      "default",
      "acceptEdits",
      "bypassPermissions",
    ] as const) {
      expect(workerPermissionMode({ mode, explicit: true })).toBe(
        "bypassPermissions"
      );
    }
  });
});

// ---- Gates (in-memory db) -------------------------------------------------------------

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const context = await import("../convex/orchestratorContext");
const run = async <T>(fn: unknown, args: unknown) =>
  (await (fn as { _handler: Handler })._handler({ db }, args)) as T;

const ORG = "org_1";
let db: FakeDb;

const seed = async (
  defaultPermissionMode: PermissionMode,
  permissionMode?: PermissionMode
) => {
  const orchestratorId = await db.insert("orchestrators", {
    organizationId: ORG,
    isLead: true,
    defaultPermissionMode,
    slug: "handoff",
  });
  const threadId = await db.insert("threads", {
    organizationId: ORG,
    leadOrchestratorId: orchestratorId,
    ...(permissionMode ? { permissionMode } : {}),
  });
  const researcher = await db.insert("agentRoles", {
    organizationId: ORG,
    slug: "investigator",
    permission: "read-only",
    approvals: [],
  });
  const fixer = await db.insert("agentRoles", {
    organizationId: ORG,
    slug: "fixer",
    permission: "edit-code",
    approvals: ["pr-ready"],
  });
  const sessionId = await db.insert("sessions", {
    threadId,
    organizationId: ORG,
    agentKey: "fixer",
    roleId: fixer,
    startedAt: 1,
  });
  await db.insert("threadAgents", {
    threadId,
    key: "fixer",
    kind: "worker",
    sessionId,
  });
  const readerSession = await db.insert("sessions", {
    threadId,
    organizationId: ORG,
    agentKey: "investigator",
    roleId: researcher,
    startedAt: 1,
  });
  await db.insert("threadAgents", {
    threadId,
    key: "investigator",
    kind: "worker",
    sessionId: readerSession,
  });
  return { threadId, fixer, orchestratorId };
};

beforeEach(() => {
  db = new FakeDb();
});

describe("gates read the thread's mode", () => {
  test("delegate: Plan only mode allows only read-only roles", async () => {
    const { threadId } = await seed("bypassPermissions", "plan");
    const fixer = await run<{ policy: string; refusal?: string }>(
      context.delegateGate,
      { threadId, role: "fixer" }
    );
    expect(fixer.policy).toBe("refuse");
    expect(fixer.refusal).toContain("Plan only mode");
    const research = await run<{ policy: string }>(context.delegateGate, {
      threadId,
      role: "investigator",
    });
    expect(research.policy).toBe("allow");
  });

  test("delegate: no override follows the lead's default", async () => {
    const { threadId: suggest } = await seed("default");
    expect(
      (
        await run<{ policy: string }>(context.delegateGate, {
          threadId: suggest,
          role: "fixer",
        })
      ).policy
    ).toBe("approval");
    const { threadId: ask } = await seed("acceptEdits");
    expect(
      (
        await run<{ policy: string }>(context.delegateGate, {
          threadId: ask,
          role: "fixer",
        })
      ).policy
    ).toBe("allow");
  });

  test("message_worker: Plan only mode refuses workers that can edit", async () => {
    const { threadId } = await seed("acceptEdits", "plan");
    expect(
      await run<string | null>(context.workerMessageGate, {
        threadId,
        workerKey: "@fixer",
      })
    ).toContain("Plan only mode");
    expect(
      await run<string | null>(context.workerMessageGate, {
        threadId,
        workerKey: "investigator",
      })
    ).toBeNull();
  });

  test("pull requests: Plan refuses, Bypass skips approval and the role's pr-ready gate", async () => {
    const { threadId: plan } = await seed("bypassPermissions", "plan");
    expect(
      await run<{ error?: string }>(context.pullRequestGate, {
        threadId: plan,
        agentKey: "fixer",
      })
    ).toMatchObject({ error: expect.stringContaining("Plan only mode") });
    const { threadId: bypass, fixer } = await seed(
      "suggest",
      "bypassPermissions"
    );
    expect(
      await run(context.pullRequestGate, {
        threadId: bypass,
        agentKey: "fixer",
      })
    ).toMatchObject({ needsApproval: false, roleGate: false });
    const { threadId: derived } = await seed("bypassPermissions");
    expect(
      await run(context.pullRequestGate, {
        threadId: derived,
        agentKey: "fixer",
        forReady: false,
      })
    ).toMatchObject({ needsApproval: false, roleGate: false });
    const { threadId: accepting } = await seed("default", "acceptEdits");
    expect(
      await run(context.pullRequestGate, {
        threadId: accepting,
        agentKey: "fixer",
      })
    ).toMatchObject({ needsApproval: true, roleGate: true });
    await db.patch("agentRoles", fixer, { approvals: [] });
    expect(
      await run(context.pullRequestGate, {
        threadId: bypass,
        agentKey: "fixer",
      })
    ).toMatchObject({ needsApproval: false, roleGate: false });
    const { threadId: accept } = await seed("bypassPermissions", "acceptEdits");
    expect(
      await run(context.pullRequestGate, {
        threadId: accept,
        agentKey: "fixer",
      })
    ).toMatchObject({ needsApproval: true });
  });
});

describe("gates resolve against the lead, whoever acts", () => {
  const addSpecialist = async (
    threadId: string,
    defaultPermissionMode: PermissionMode
  ) => {
    const specialistId = await db.insert("orchestrators", {
      organizationId: ORG,
      isLead: false,
      defaultPermissionMode,
      slug: "security",
    });
    await db.insert("threadAgents", {
      threadId,
      key: "security",
      kind: "orchestrator",
      orchestratorId: specialistId,
    });
  };

  test("a specialist's own default never loosens the thread's mode", async () => {
    const { threadId } = await seed("default");
    await addSpecialist(threadId, "bypassPermissions");
    expect(
      await run(context.pullRequestGate, {
        threadId,
        agentKey: "fixer",
        actorKey: "security",
      })
    ).toMatchObject({ needsApproval: true, roleGate: true });
  });

  test("a specialist's own Plan default never blocks the thread's mode", async () => {
    const { threadId } = await seed("bypassPermissions");
    await addSpecialist(threadId, "plan");
    expect(
      await run<string | null>(context.workerMessageGate, {
        threadId,
        workerKey: "fixer",
        actorKey: "security",
      })
    ).toBeNull();
  });

  test("merge: Plan refuses, Ask needs an approval, Bypass doesn't", async () => {
    const merge = await import("../convex/orchestratorMerge");
    const policyOf = async (
      mode: PermissionMode,
      override?: PermissionMode
    ) => {
      const { threadId } = await seed(mode, override);
      const gate = await run<{ policy?: string }>(merge.mergeGate, {
        threadId,
        agentKey: "fixer",
      });
      return gate.policy;
    };
    expect(await policyOf("plan")).toBe("refuse");
    expect(await policyOf("bypassPermissions", "default")).toBe("approval");
    expect(await policyOf("acceptEdits")).toBe("approval");
    expect(await policyOf("plan", "bypassPermissions")).toBe("allow");
  });

  test("MCP writes: Plan refuses, Edit freely asks, Bypass runs", async () => {
    const mcp = await import("../convex/orchestratorMcp");
    const gateOf = async (mode: PermissionMode) => {
      const { threadId } = await seed(mode);
      return await run<{ autonomous: boolean; planMode?: boolean }>(
        mcp.writeGate,
        {
          threadId,
          bridgedName: "mcp__linear__save_issue",
          integrationId: "linear",
          name: "save_issue",
        }
      );
    };
    expect(await gateOf("plan")).toMatchObject({
      autonomous: false,
      planMode: true,
    });
    expect(await gateOf("acceptEdits")).toMatchObject({
      autonomous: false,
      planMode: false,
    });
    expect(await gateOf("bypassPermissions")).toMatchObject({
      autonomous: true,
      planMode: false,
    });
  });
});
