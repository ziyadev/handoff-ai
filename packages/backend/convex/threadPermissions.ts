import { commandToolFor } from "./mcpCommandTools";
import type { Autonomy } from "./teamModel";
import type {
  ApprovalPurpose,
  AutoApproveKind,
  AutoApproveRule,
  PermissionMode,
  WorkerPermissionMode,
} from "./threadModel";

// Permission modes: ONE vocabulary for both controls. An orchestrator's
// `defaultPermissionMode` (its settings) is the default for threads it
// leads; the composer's picker sets a per-thread override
// (`threads.permissionMode`). The effective mode is the override, else the
// thread lead's default: always the lead's, whichever orchestrator acts, so
// the composer and every gate agree. Every tool gate asks `permissionGate`
// and worker turns get `workerPermissionMode`; nothing else compares modes.
// Pure module, safe to import from the web app.

/** Labels and descriptions shared by the composer and the orchestrator settings. */
export const PERMISSION_MODE_INFO: Record<
  PermissionMode,
  { description: string; label: string; short: string }
> = {
  plan: {
    label: "Plan mode",
    short: "Plan",
    description:
      "Read-only: delegates only to read-only roles, workers run in plan mode. Proposes a plan; no edits, PRs, merges or tool changes.",
  },
  default: {
    label: "Ask before acting",
    short: "Ask",
    description:
      "Asks a person before delegating any work, opening or merging PRs and changing tools or the workspace.",
  },
  acceptEdits: {
    label: "Auto-accept edits",
    short: "Auto-edit",
    description:
      "Delegates and lets workers edit on their own; still asks before PRs, merges and tool or workspace changes.",
  },
  bypassPermissions: {
    label: "Bypass permissions",
    short: "Bypass",
    description:
      "Never asks. Delegates, opens and merges PRs (CI must pass) and changes tools without approval, role gates included.",
  },
};

/** Least to most permissive (also the pickers' order). */
export const PERMISSION_MODES = [
  "plan",
  "default",
  "acceptEdits",
  "bypassPermissions",
] as const satisfies readonly PermissionMode[];

export const PERMISSION_MODE_LABELS: Record<PermissionMode, string> = {
  plan: PERMISSION_MODE_INFO.plan.label,
  default: PERMISSION_MODE_INFO.default.label,
  acceptEdits: PERMISSION_MODE_INFO.acceptEdits.label,
  bypassPermissions: PERMISSION_MODE_INFO.bypassPermissions.label,
};

/** How permissive a mode is (raising it needs a person). */
export const permissionModeRank = (mode: PermissionMode): number =>
  PERMISSION_MODES.indexOf(mode);

/** New orchestrators (and legacy rows with neither field). */
export const DEFAULT_PERMISSION_MODE: PermissionMode = "acceptEdits";

// Legacy `autonomy` values, mapped to the mode each one was enforced as
// (migrations.orchestratorAutonomyToMode rewrites the rows).
const MODE_FOR_AUTONOMY: Record<Autonomy, PermissionMode> = {
  suggest: "default",
  ask: "acceptEdits",
  autonomous: "bypassPermissions",
};

/** The mode a legacy autonomy value was enforced as. */
export const permissionModeForAutonomy = (autonomy: Autonomy): PermissionMode =>
  MODE_FOR_AUTONOMY[autonomy];

/** The fields an orchestrator's default mode is read from. */
export interface ModeSource {
  /** Legacy (pre-migration rows only). */
  autonomy?: Autonomy;
  defaultPermissionMode?: PermissionMode;
}

/** An orchestrator's default mode for the threads it leads. */
export const orchestratorDefaultMode = (
  orchestrator: ModeSource | null
): PermissionMode => {
  if (orchestrator?.defaultPermissionMode) {
    return orchestrator.defaultPermissionMode;
  }
  return orchestrator?.autonomy
    ? permissionModeForAutonomy(orchestrator.autonomy)
    : DEFAULT_PERMISSION_MODE;
};

/** The thread's override when set, else its lead's default. */
export const effectivePermissionMode = (
  thread: { permissionMode?: PermissionMode },
  lead: ModeSource | null
): PermissionMode => thread.permissionMode ?? orchestratorDefaultMode(lead);

/** A thread's effective mode, and whether people overrode it on the thread. */
export interface ThreadPermission {
  /** False: the lead's default. */
  explicit: boolean;
  mode: PermissionMode;
}

/** The thread's override (explicit), else its lead's default. */
export const threadPermission = (
  thread: { permissionMode?: PermissionMode },
  lead: ModeSource | null
): ThreadPermission => ({
  mode: effectivePermissionMode(thread, lead),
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
 * decides, overridden or the lead's default alike: the composer shows that
 * mode, so Bypass permissions never asks a person.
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

/**
 * Whether people turned approvals off on the thread (Bypass permissions sits
 * on top of every approval rule): request_approval is refused and pending
 * asks are withdrawn, except workspace changes that always ask a person
 * (they file their own approval, purpose `workspace_change`) and the merge
 * approval the merge gate asks for (risky PRs, a red base).
 */
export const approvalsOff = ({ mode }: ThreadPermission): boolean =>
  mode === "bypassPermissions";

// ---- Always allow -------------------------------------------------------------------

const BRIDGED_MCP_TOOL =
  /^mcp__(?<server>[A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)*)__(?<name>[A-Za-z0-9_-]+)$/u;
const CAMEL_BOUNDARY = /(?<=[a-z0-9])(?=[A-Z])/u;
const NAME_SEPARATOR = /[^A-Za-z0-9]+/u;
/** Tools that merge or handle secrets ask a person every time. */
const ALWAYS_ASK_WORD =
  /^(?:auto)?merges?$|^secrets?$|^tokens?$|^credentials?$|^passwords?$|^passwd$|^(?:api|access|private|public|ssh|deploy)?keys?$|^env$|^environments?$/u;

const asksEveryTime = (name: string): boolean =>
  name
    .split(NAME_SEPARATOR)
    .flatMap((part) => part.split(CAMEL_BOUNDARY))
    .some((word) => ALWAYS_ASK_WORD.test(word.toLowerCase()));

/**
 * Whether an MCP write tool may be allowed for good: a bridged name (so it
 * names one tool on one server), not a merge or a tool that handles secrets,
 * and not a command runner, whose name says nothing about what a call does.
 */
const mcpToolEligible = (tool: string): boolean => {
  const { server, name } = BRIDGED_MCP_TOOL.exec(tool)?.groups ?? {};
  return (
    server !== undefined &&
    name !== undefined &&
    commandToolFor(server, name) === undefined &&
    !asksEveryTime(name)
  );
};

/**
 * Whether people may answer an approval with "Always allow on this thread".
 * An allow-list: merges, workspace changes, role changes, memory
 * suggestions and requests without a purpose always ask.
 */
export const autoApproveEligible = (
  purpose: ApprovalPurpose | undefined
): purpose is Extract<ApprovalPurpose, { kind: AutoApproveKind }> => {
  switch (purpose?.kind) {
    case "delegate":
    case "open_pr":
    case "mark_ready":
      return true;
    case "mcp_write":
      return mcpToolEligible(purpose.tool);
    default:
      return false;
  }
};

/** Whether people always allow this action on the thread. */
export const autoApproved = (
  thread: { autoApprove?: readonly AutoApproveRule[] },
  purpose: ApprovalPurpose | undefined
): boolean =>
  autoApproveEligible(purpose) &&
  (thread.autoApprove ?? []).some(
    (rule) =>
      rule.kind === purpose.kind &&
      (purpose.kind !== "mcp_write" || rule.tool === purpose.tool)
  );

/**
 * `autoApproved` for one MCP call. The provider's own tool name is checked
 * too: a long bridged name is clipped and may hide what the tool does.
 */
export const mcpWriteAutoApproved = (
  thread: { autoApprove?: readonly AutoApproveRule[] },
  target: { bridgedName: string; integrationId: string; name: string }
): boolean =>
  commandToolFor(target.integrationId, target.name) === undefined &&
  !asksEveryTime(target.name) &&
  autoApproved(thread, { kind: "mcp_write", tool: target.bridgedName });

/** "opening pull requests", "using mcp__linear__create_issue". */
export const autoApproveLabel = (
  rule: Pick<AutoApproveRule, "kind" | "tool">
): string => {
  switch (rule.kind) {
    case "delegate":
      return "delegating work";
    case "open_pr":
      return "opening pull requests";
    case "mark_ready":
      return "marking pull requests ready";
    default:
      return `using ${rule.tool}`;
  }
};

/** What people always allow on the thread, one label per rule. */
export const autoApproveLabels = (thread: {
  autoApprove?: readonly AutoApproveRule[];
}): string[] => (thread.autoApprove ?? []).map(autoApproveLabel);

/** request_approval's refusal while approvals are off (Bypass permissions). */
export const BYPASS_APPROVAL_REFUSAL =
  "Bypass permissions: approvals are off on this thread. Do the action directly; delegate, open_pull_request, mark_pr_ready, merge_pull_request and MCP writes run without one. If you're truly blocked on something only a person can decide, say so in your message and @mention them.";

/** The tool result for an action Plan mode refuses (`what`: "opening a PR"). */
export const planModeRefusal = (what: string): string =>
  `This thread is in Plan mode, so ${what} is off: no side effects. Investigate with read-only tools (and read-only roles), post your plan, and ask a person to switch the thread's permission mode to carry it out.`;

/**
 * How a worker turn runs. Plan mode runs workers in the CLI's plan mode
 * (read-only, nothing that would prompt; packages/runtime run-stream.ts).
 * Every other mode runs them unattended: a headless worker can't answer a
 * permission prompt, so Ask / Auto-accept gate the work before it starts
 * (delegation, PR, merge approvals) and the sandbox, the role's git token and
 * MCP grants bound what it can touch.
 */
export const workerPermissionMode = ({
  mode,
}: ThreadPermission): WorkerPermissionMode =>
  mode === "plan" ? "plan" : "bypassPermissions";

/** Per-turn rule text for the orchestrator's thread state. */
const PERMISSION_MODE_RULES: Record<PermissionMode, string> = {
  default:
    "you only propose. Before you delegate any work, call request_approval (purpose delegate) and wait for a yes. Opening a PR, mark_pr_ready, merging, MCP writes and workspace changes each need their own approval too.",
  acceptEdits:
    "you may delegate investigations and fixes on your own, and message workers. Call request_approval before opening a pull request, mark_pr_ready, merging, MCP writes or anything risky (migrations, production data, deleting things), then wait. Workspace changes file their own approval.",
  plan: "no side effects. delegate (except to read-only roles), message_worker to workers that can edit, open_pull_request, mark_pr_ready, merge_pull_request, MCP writes, workspace changes and update_role are refused. Workers run in their CLI's plan mode: they read and investigate but can't edit or commit. Investigate with reads and read-only roles, post the plan in one message, and ask a person to switch the thread's mode to carry it out.",
  bypassPermissions:
    "people turned approvals off: you proceed on your own and don't ask for confirmation. Thread approvals and role approval gates (migrations, prod-queries, pr-ready) are off: delegate, open_pull_request, mark_pr_ready, merge_pull_request, MCP writes and workspace changes run directly, and request_approval is refused for every purpose except merge. Never ask before opening a PR or merging a clean one, and don't tell people you're waiting on them. The merge gate still asks a person in this mode: a PR that touches dependencies, lockfiles, migrations, CI config or root config, or is large, and a PR whose failing checks also fail on the base branch (pre-existing), need request_approval with purpose {kind: \"merge\", agent} (or request_human when the repository blocks merges on a red base), then wait with on approval. Still enforced: budget hard caps, read-only roles' scope (they never push), and GitHub's facts (a draft PR must be marked ready first; a closed or merged PR can't merge). When CI fails because of the branch, have the worker fix it and merge once green; never record ci_scope to get around red CI yourself. Workspace changes that always need a person (privilege or budget raises, destructive changes) still file their own approval.",
};

/** The rule text for the thread's permission (what permissionGate enforces). */
export const permissionModeRules = ({ mode }: ThreadPermission): string =>
  PERMISSION_MODE_RULES[mode];
