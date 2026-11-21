import type { Autonomy } from "./teamModel";
import type { PermissionMode } from "./threadModel";

// What a thread's permission mode lets its orchestrators do (the composer's
// picker). One effective mode per thread: the mode set on the thread, else
// the one matching the acting orchestrator's autonomy. The picker shows the
// effective mode, so the tools enforce exactly that mode whether it was set
// on the thread or derived. Every tool gate asks `permissionGate`; nothing
// else compares modes. Pure module, safe to import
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
 * What the thread's permission says about `action`. The effective mode
 * decides, set on the thread or derived from autonomy alike: the composer
 * shows that mode, so Bypass permissions never asks a person.
 */
export const permissionGate = (
  { mode }: ThreadPermission,
  action: GatedAction
): GateDecision => POLICY[mode][action];

/**
 * Whether a role's approval gate (e.g. `pr-ready`) applies. Bypass
 * permissions lifts it like every other ask-a-person gate; the other modes
 * keep it as team policy.
 */
export const roleGateApplies = ({ mode }: ThreadPermission): boolean =>
  mode !== "bypassPermissions";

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
    "people turned approvals off: you proceed on your own and never ask for confirmation. Delegate, open pull requests, mark_pr_ready, merge_pull_request, MCP writes and workspace changes run directly, even where a role lists an approval gate (e.g. pr-ready); don't call request_approval for them and don't tell people you're waiting on them. Safety checks still apply: a PR must be ready (not a draft) and its CI must pass before it merges. Only workspace changes that always need a person (privilege or budget raises, destructive changes) still file their own approval.",
};

/** The rule text for the thread's permission (what permissionGate enforces). */
export const permissionModeRules = ({ mode }: ThreadPermission): string =>
  PERMISSION_MODE_RULES[mode];
