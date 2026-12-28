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

/**
 * The names and one-line meanings people see, everywhere a mode is shown.
 * Job-neutral: agents write newsletters as often as code. The composer
 * offers three (`MAIN_PERMISSION_MODES`); "Ask before every change" sits
 * under More.
 */
export const PERMISSION_MODE_INFO: Record<
  PermissionMode,
  { description: string; label: string }
> = {
  plan: {
    label: "Plan first",
    description: "Shows you a plan. Changes nothing until you say go.",
  },
  default: {
    label: "Ask before every change",
    description: "Checks with you before each step that changes something.",
  },
  acceptEdits: {
    label: "Work, ask before big steps",
    description:
      "Does the work. Asks before sending, publishing, deleting or spending.",
  },
  bypassPermissions: {
    label: "Don't ask",
    description: "Does everything without asking. For work you fully trust.",
  },
};

/** The three modes the composer offers up front, least to most permissive. */
export const MAIN_PERMISSION_MODES = [
  "plan",
  "acceptEdits",
  "bypassPermissions",
] as const satisfies readonly PermissionMode[];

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

/** What a mode is read from on a thread (a Home chat runs with full autonomy). */
export interface ModeThread {
  kind?: "chat" | "task";
  permissionMode?: PermissionMode;
}

/**
 * The mode a Home chat runs in unless people set one: works, and asks before
 * big steps (the same safe default new chats start on).
 */
export const CHAT_PERMISSION_MODE: PermissionMode = "acceptEdits";

/** The thread's override when set, else (a chat: CHAT_PERMISSION_MODE) its lead's default. */
export const effectivePermissionMode = (
  thread: ModeThread,
  lead: ModeSource | null
): PermissionMode =>
  thread.permissionMode ??
  (thread.kind === "chat"
    ? CHAT_PERMISSION_MODE
    : orchestratorDefaultMode(lead));

/** A thread's effective mode, and whether people overrode it on the thread. */
export interface ThreadPermission {
  /** False: the lead's default. */
  explicit: boolean;
  mode: PermissionMode;
}

/** The thread's override (explicit), else its lead's default. */
export const threadPermission = (
  thread: ModeThread,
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
 * mode, so Don't ask mode never asks a person.
 */
export const permissionGate = (
  { mode }: ThreadPermission,
  action: GatedAction
): GateDecision => POLICY[mode][action];

/**
 * Whether a role's ask-first list applies. Bypass permissions lifts it like
 * every other ask-a-person gate; the other modes keep it as team policy.
 */
export const roleGateApplies = ({ mode }: ThreadPermission): boolean =>
  mode !== "bypassPermissions";

/**
 * Whether people turned approvals off on the thread (Never ask mode sits
 * on top of every approval rule): request_approval is refused and pending
 * asks are withdrawn, except workspace changes that always ask a person
 * (they file their own approval, purpose `workspace_change`) and the merge
 * approval the merge gate asks for (risky PRs, a red base).
 */
export const approvalsOff = ({ mode }: ThreadPermission): boolean =>
  mode === "bypassPermissions";

// ---- Always allow -------------------------------------------------------------------

/**
 * The only MCP writes people may allow for good: creating and editing
 * tickets, comments and pages. Everything else asks every time: other
 * providers and custom servers, every GitHub write (files, branches,
 * reviews, workflow runs), and tools added to a server later. These names
 * are all short enough to be bridged unclipped (mcpGrants.mcpToolName).
 */
const LOW_RISK_MCP_WRITES: Readonly<Record<string, readonly string[]>> = {
  linear: [
    "create_comment",
    "create_document",
    "create_issue",
    "save_comment",
    "save_issue",
    "update_document",
    "update_issue",
  ],
  notion: [
    "notion-create-comment",
    "notion-create-pages",
    "notion-update-page",
  ],
};
const CAMEL_BOUNDARY = /(?<=[a-z0-9])(?=[A-Z])/u;
const NAME_SEPARATOR = /[^A-Za-z0-9]+/u;
/** Second layer: never allowed for good, even if listed above by mistake. */
const ALWAYS_ASK_WORD =
  /^(?:auto)?merges?$|^secrets?$|^tokens?$|^credentials?$|^passwords?$|^passwd$|^(?:api|access|private|public|ssh|deploy)?keys?$|^(?:set|un)?env$|^environments?$|^push$|^delete$|^remove$|^run$|^exec$|^execute$|^deploys?$|^workflows?$/u;

const asksEveryTime = (name: string): boolean =>
  name
    .split(NAME_SEPARATOR)
    .flatMap((part) => part.split(CAMEL_BOUNDARY))
    .some((word) => ALWAYS_ASK_WORD.test(word.toLowerCase()));

/** Each listed tool by every way an ask may name it, with its own server. */
const LOW_RISK_TOOL_BY_NAME: ReadonlyMap<string, string> = new Map(
  Object.entries(LOW_RISK_MCP_WRITES).flatMap(([integrationId, names]) =>
    names
      .filter((name) => !asksEveryTime(name))
      .flatMap((name): [string, string][] => {
        const bridged = `mcp__${integrationId}__${name}`;
        return [
          [bridged, bridged],
          [`${integrationId}/${name}`, bridged],
          [`${integrationId}.${name}`, bridged],
        ];
      })
  )
);

/**
 * The bridged name of an MCP write people may allow for good, else
 * undefined. A bare tool name doesn't say which server, so it never counts.
 */
export const alwaysAllowableTool = (tool: string): string | undefined =>
  LOW_RISK_TOOL_BY_NAME.get(tool.trim());

/**
 * Whether people may answer an approval with "Always allow on this thread".
 * An allow-list: merges, workspace changes, role changes and requests
 * without a purpose always ask.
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
      return alwaysAllowableTool(purpose.tool) !== undefined;
    default:
      return false;
  }
};

/** Whether a stored rule is of a kind that may still be allowed for good. */
export const autoApproveRuleEligible = (
  rule: Pick<AutoApproveRule, "kind" | "tool">
): boolean =>
  rule.kind !== "mcp_write" ||
  (rule.tool !== undefined && alwaysAllowableTool(rule.tool) === rule.tool);

/**
 * Whether one of `rules` allows this action. Pass the rules in force
 * (threadAutoApprove.activeAutoApprove), not the thread's stored ones.
 */
export const autoApproved = (
  rules: readonly AutoApproveRule[],
  purpose: ApprovalPurpose | undefined
): boolean => {
  if (!autoApproveEligible(purpose)) {
    return false;
  }
  const tool =
    purpose.kind === "mcp_write"
      ? alwaysAllowableTool(purpose.tool)
      : undefined;
  return rules.some((rule) => rule.kind === purpose.kind && rule.tool === tool);
};

/** `autoApproved` for one MCP call, by the server's own id and tool name. */
export const mcpWriteAutoApproved = (
  rules: readonly AutoApproveRule[],
  target: { integrationId: string; name: string }
): boolean =>
  autoApproved(rules, {
    kind: "mcp_write",
    tool: `${target.integrationId}/${target.name}`,
  });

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

/** request_approval's refusal while approvals are off (Never ask mode). */
export const BYPASS_APPROVAL_REFUSAL =
  "Don't ask mode: approvals are off on this thread. Do the action directly; delegate, open_pull_request, mark_pr_ready, merge_pull_request and MCP writes run without one. If you're truly blocked on something only a person can decide, say so in your message and @mention them.";

/** The tool result for an action Plan only mode refuses (`what`: "opening a PR"). */
export const planModeRefusal = (what: string): string =>
  `This thread is in Plan first mode, so ${what} is off: no side effects. Investigate with read-only tools (and read-only roles), post your plan, and ask a person to switch the thread's permission mode to carry it out.`;

/**
 * How a worker turn runs. Plan only mode runs workers in the CLI's plan mode
 * (read-only, nothing that would prompt; packages/runtime run-stream.ts).
 * Every other mode runs them unattended: a headless worker can't answer a
 * permission prompt, so Ask / Edit freely gate the work before it starts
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
    "people turned approvals off: you proceed on your own and don't ask for confirmation. Thread approvals and roles' ask-first lists are off: delegate, open_pull_request, mark_pr_ready, merge_pull_request, MCP writes and workspace changes run directly, and request_approval is refused for every purpose except merge. Never ask before opening a PR or merging a clean one, and don't tell people you're waiting on them. The merge gate still asks a person in this mode: a PR that touches dependencies, lockfiles, migrations, CI config or root config, or is large, and a PR whose failing checks also fail on the base branch (pre-existing), need request_approval with purpose {kind: \"merge\", agent} (or request_human when the repository blocks merges on a red base), then wait with on approval. Still enforced: read-only roles' scope (they never push), and GitHub's facts (a draft PR must be marked ready first; a closed or merged PR can't merge). When CI fails because of the branch, have the worker fix it and merge once green; never record ci_scope to get around red CI yourself. Workspace changes that always need a person (privilege raises, destructive changes) still file their own approval.",
};

/** The rule text for the thread's permission (what permissionGate enforces). */
export const permissionModeRules = ({ mode }: ThreadPermission): string =>
  PERMISSION_MODE_RULES[mode];
