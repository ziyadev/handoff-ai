import { beforeEach, describe, expect, test } from "bun:test";
import type { PermissionMode } from "../convex/threadModel";
import type { GatedAction } from "../convex/threadPermissions";
import {
  effectivePermissionMode,
  permissionGate,
  permissionModeForAutonomy,
  planModeRefusal,
  roleGateApplies,
  threadPermission,
} from "../convex/threadPermissions";
import { FakeDb } from "./fake-db";

// Thread permission modes (threadPermissions.ts): the policy table every tool
// gate asks, the autonomy fallback for threads without a mode, and the
// delegate / PR / worker-message gates reading the thread's mode.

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
  test("Ask before edits: delegating and every change need an approval", () => {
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

  test("Auto-accept edits: delegate freely, changes need an approval", () => {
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

  test("Plan mode: only read-only research runs", () => {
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

  test("Bypass permissions set on the thread: nothing needs an approval", () => {
    for (const action of ACTIONS) {
      expect(
        permissionGate({ mode: "bypassPermissions", explicit: true }, action)
      ).toBe("allow");
    }
  });

  test("Bypass derived from autonomous autonomy decides like an explicit one", () => {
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

describe("effectivePermissionMode", () => {
  test("without a thread mode, the orchestrator's autonomy decides", () => {
    expect(permissionModeForAutonomy("suggest")).toBe("default");
    expect(permissionModeForAutonomy("ask")).toBe("acceptEdits");
    expect(permissionModeForAutonomy("autonomous")).toBe("bypassPermissions");
    expect(effectivePermissionMode({}, { autonomy: "suggest" })).toBe(
      "default"
    );
    expect(effectivePermissionMode({}, null)).toBe("acceptEdits");
  });

  test("threadPermission says whether the mode was set on the thread", () => {
    expect(threadPermission({}, { autonomy: "autonomous" })).toEqual({
      mode: "bypassPermissions",
      explicit: false,
    });
    expect(
      threadPermission(
        { permissionMode: "bypassPermissions" },
        { autonomy: "suggest" }
      )
    ).toEqual({ mode: "bypassPermissions", explicit: true });
  });

  test("the thread's mode wins over autonomy", () => {
    expect(
      effectivePermissionMode(
        { permissionMode: "plan" },
        { autonomy: "autonomous" }
      )
    ).toBe("plan");
    expect(
      effectivePermissionMode(
        { permissionMode: "bypassPermissions" },
        { autonomy: "suggest" }
      )
    ).toBe("bypassPermissions");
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
  autonomy: "ask" | "autonomous" | "suggest",
  permissionMode?: PermissionMode
) => {
  const orchestratorId = await db.insert("orchestrators", {
    organizationId: ORG,
    isLead: true,
    autonomy,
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
  return { threadId, fixer };
};

beforeEach(() => {
  db = new FakeDb();
});

describe("gates read the thread's mode", () => {
  test("delegate: Plan mode allows only read-only roles", async () => {
    const { threadId } = await seed("autonomous", "plan");
    const fixer = await run<{ policy: string; refusal?: string }>(
      context.delegateGate,
      { threadId, role: "fixer" }
    );
    expect(fixer.policy).toBe("refuse");
    expect(fixer.refusal).toContain("Plan mode");
    const research = await run<{ policy: string }>(context.delegateGate, {
      threadId,
      role: "investigator",
    });
    expect(research.policy).toBe("allow");
  });

  test("delegate: no thread mode falls back to the autonomy", async () => {
    const { threadId: suggest } = await seed("suggest");
    expect(
      (
        await run<{ policy: string }>(context.delegateGate, {
          threadId: suggest,
          role: "fixer",
        })
      ).policy
    ).toBe("approval");
    const { threadId: ask } = await seed("ask");
    expect(
      (
        await run<{ policy: string }>(context.delegateGate, {
          threadId: ask,
          role: "fixer",
        })
      ).policy
    ).toBe("allow");
  });

  test("message_worker: Plan mode refuses workers that can edit", async () => {
    const { threadId } = await seed("ask", "plan");
    expect(
      await run<string | null>(context.workerMessageGate, {
        threadId,
        workerKey: "@fixer",
      })
    ).toContain("Plan mode");
    expect(
      await run<string | null>(context.workerMessageGate, {
        threadId,
        workerKey: "investigator",
      })
    ).toBeNull();
  });

  test("pull requests: Plan refuses, Bypass skips approval and the role's pr-ready gate", async () => {
    const { threadId: plan } = await seed("autonomous", "plan");
    expect(
      await run<{ error?: string }>(context.pullRequestGate, {
        threadId: plan,
        agentKey: "fixer",
      })
    ).toMatchObject({ error: expect.stringContaining("Plan mode") });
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
    const { threadId: derived } = await seed("autonomous");
    expect(
      await run(context.pullRequestGate, {
        threadId: derived,
        agentKey: "fixer",
        forReady: false,
      })
    ).toMatchObject({ needsApproval: false, roleGate: false });
    const { threadId: accepting } = await seed("suggest", "acceptEdits");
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
    const { threadId: accept } = await seed("autonomous", "acceptEdits");
    expect(
      await run(context.pullRequestGate, {
        threadId: accept,
        agentKey: "fixer",
      })
    ).toMatchObject({ needsApproval: true });
  });
});
