import type { Autonomy } from "./teamModel";
import type { PermissionMode } from "./threadModel";

// What a thread's permission mode lets its orchestrators do (the composer's
// picker). One effective mode per thread: the mode set on the thread, else
// the one matching the acting orchestrator's autonomy, so threads without a
// mode behave as before (a derived mode never merges without an approval;
// only an explicit Bypass permissions does). Every tool gate asks
// `permissionGate`; nothing else compares modes. Pure module, safe to import
// from the web app.

export const PERMISSION_MODE_LABELS: Record<PermissionMode, string> = {
  default: "Ask before edits",
  acceptEdits: "Auto-accept edits",
  plan: "Plan mode",
  bypassPermissions: "Bypass permissions",
};

const MODE_FOR_AUTONOMY: Record<Autonomy, PermissionMode> = {
  suggest: "default",
  ask: "acceptEdits",
  autonomous: "bypassPermissions",
};

/** The mode an orchestrator's autonomy stands for. */
export const permissionModeForAutonomy = (autonomy: Autonomy): PermissionMode =>
  MODE_FOR_AUTONOMY[autonomy];

/** The thread's mode when set, else the acting orchestrator's autonomy. */
export const effectivePermissionMode = (
  thread: { permissionMode?: PermissionMode },
  orchestrator: { autonomy: Autonomy } | null
): PermissionMode =>
  thread.permissionMode ??
  permissionModeForAutonomy(orchestrator?.autonomy ?? "ask");

/** A thread's effective mode, and whether people set it on the thread. */
export interface ThreadPermission {
  /** False: derived from the acting orchestrator's autonomy. */
  explicit: boolean;
  mode: PermissionMode;
}

/** The thread's mode when set (explicit), else the orchestrator's autonomy. */
export const threadPermission = (
  thread: { permissionMode?: PermissionMode },
  orchestrator: { autonomy: Autonomy } | null
): ThreadPermission => ({
  mode: effectivePermissionMode(thread, orchestrator),
  explicit: thread.permissionMode !== undefined,
});

/** Orchestrator actions a mode gates. */
export type GatedAction =
  /** delegate to a role that may change code. */
  | "delegate"
  /** delegate to a read-only role (research). */
  | "delegate_read_only"
  /** message_worker to a worker that may change code. */
  | "message_worker"
  /** message_worker to a read-only worker. */
  | "message_read_only_worker"
  /** open_pull_request, mark_pr_ready. */
  | "pull_request"
  /** merge_pull_request. */
  | "merge"
  /** An MCP tool call that changes something. */
  | "mcp_write"
  /** A Handoff workspace write (handoff_call, update_role). */
  | "workspace_write";

/** allow: run now; approval: needs an approved request first; refuse: never. */
export type GateDecision = "allow" | "approval" | "refuse";

const POLICY: Record<PermissionMode, Record<GatedAction, GateDecision>> = {
  default: {
    delegate: "approval",
    delegate_read_only: "approval",
    message_worker: "allow",
    message_read_only_worker: "allow",
    pull_request: "approval",
    merge: "approval",
    mcp_write: "approval",
    workspace_write: "approval",
  },
  acceptEdits: {
    delegate: "allow",
    delegate_read_only: "allow",
    message_worker: "allow",
    message_read_only_worker: "allow",
    pull_request: "approval",
    merge: "approval",
    mcp_write: "approval",
    workspace_write: "approval",
  },
  plan: {
    delegate: "refuse",
    delegate_read_only: "allow",
    message_worker: "refuse",
    message_read_only_worker: "allow",
    pull_request: "refuse",
    merge: "refuse",
    mcp_write: "refuse",
    workspace_write: "refuse",
  },
  bypassPermissions: {
    delegate: "allow",
    delegate_read_only: "allow",
    message_worker: "allow",
    message_read_only_worker: "allow",
    pull_request: "allow",
    merge: "allow",
    mcp_write: "allow",
    workspace_write: "allow",
  },
};

/**
 * What the thread's permission says about `action`. Merging without an
 * approval takes an explicit Bypass permissions: one derived from autonomy
 * (threads without a mode) still needs the merge approval, as before modes.
 */
export const permissionGate = (
  { mode, explicit }: ThreadPermission,
  action: GatedAction
): GateDecision => {
  const decision = POLICY[mode][action];
  if (action === "merge" && decision === "allow" && !explicit) {
    return "approval";
  }
  return decision;
};

/** The tool result for an action Plan mode refuses (`what`: "opening a PR"). */
export const planModeRefusal = (what: string): string =>
  `This thread is in Plan mode, so ${what} is off: no side effects. Investigate with read-only tools (and read-only roles), post your plan, and ask a person to switch the thread's permission mode to carry it out.`;

/** Per-turn rule text for the orchestrator's thread state. */
const PERMISSION_MODE_RULES: Record<PermissionMode, string> = {
  default:
    "you only propose. Before you delegate any work, call request_approval (purpose delegate) and wait for a yes. Opening a PR, mark_pr_ready, merging, MCP writes and workspace changes each need their own approval too.",
  acceptEdits:
    "you may delegate investigations and fixes on your own, and message workers. Call request_approval before opening a pull request, mark_pr_ready, merging, MCP writes or anything risky (migrations, production data, deleting things), then wait. Workspace changes file their own approval.",
  plan: "no side effects. delegate (except to read-only roles), message_worker to workers that can edit, open_pull_request, mark_pr_ready, merge_pull_request, MCP writes, workspace changes and update_role are refused. Investigate with reads and read-only roles, post the plan in one message, and ask a person to switch the thread's mode to carry it out.",
  bypassPermissions:
    "you proceed on your own: delegate, open and ready pull requests, merge (CI must still pass), MCP writes and workspace changes run without approvals. Still request_approval for anything a role lists as an approval gate (e.g. pr-ready is team policy) and for workspace changes that always need a person.",
};

const DERIVED_BYPASS_RULE =
  "you proceed on your own: delegate, open and ready pull requests, MCP writes and workspace changes run without approvals. Merging still needs its own approved request_approval (purpose merge). Still request_approval for anything a role lists as an approval gate (e.g. pr-ready is team policy) and for workspace changes that always need a person.";

/** The rule text for the thread's permission (what permissionGate enforces). */
export const permissionModeRules = ({
  mode,
  explicit,
}: ThreadPermission): string =>
  mode === "bypassPermissions" && !explicit
    ? DERIVED_BYPASS_RULE
    : PERMISSION_MODE_RULES[mode];
