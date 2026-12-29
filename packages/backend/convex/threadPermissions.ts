import type { Autonomy } from "./teamModel";
import type { PermissionMode, WorkerPermissionMode } from "./threadModel";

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
  | "workspace_write"
  /** A change to the person's own files (a folder routine's move_file). */
  | "file_write";

/**
 * allow: run now; approval: needs an approved request first; ask_first:
 * runs on its own only when it falls under none of the person's Ask me
 * first lines (askFirstCheck); refuse: never.
 */
export type GateDecision = "allow" | "approval" | "ask_first" | "refuse";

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
    file_write: "ask_first",
  },
  acceptEdits: {
    delegate: "allow",
    delegate_read_only: "allow",
    message_worker: "allow",
    message_read_only_worker: "allow",
    pull_request: "ask_first",
    merge: "approval",
    mcp_write: "ask_first",
    workspace_write: "approval",
    file_write: "ask_first",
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
    file_write: "refuse",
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
    file_write: "allow",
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

// ---- Ask me first ---------------------------------------------------------------------

/** What a gated call says when it falls under none of the Ask me first lines. */
export const ASK_FIRST_NONE = "none";

const CAMEL_BOUNDARY = /(?<=[a-z0-9])(?=[A-Z])/u;
const NAME_SEPARATOR = /[^A-Za-z0-9]+/u;
const WHITESPACE = /\s+/gu;
/** Tool-name words that ask every time, whatever the agent says. */
const ALWAYS_ASK_WORD =
  /^(?:auto)?merges?$|^secrets?$|^tokens?$|^credentials?$|^passwords?$|^passwd$|^(?:api|access|private|public|ssh|deploy)?keys?$|^(?:set|un)?env$|^environments?$|^push$|^delete$|^remove$|^run$|^exec$|^execute$|^deploys?$|^workflows?$/u;

/**
 * The floor under the Ask me first list: an MCP write whose name deletes,
 * merges, deploys, runs something or touches secrets asks a person every
 * time, even when the agent says it falls under no line.
 */
export const mcpWriteAlwaysAsks = (name: string): boolean =>
  name
    .split(NAME_SEPARATOR)
    .flatMap((part) => part.split(CAMEL_BOUNDARY))
    .some((word) => ALWAYS_ASK_WORD.test(word.toLowerCase()));

const sameLine = (a: string, b: string): boolean =>
  a.replace(WHITESPACE, " ").trim().toLowerCase() ===
  b.replace(WHITESPACE, " ").trim().toLowerCase();

export interface AskFirstCheck {
  /** The call needs a person's yes before it runs. */
  ask: boolean;
  /** The list line it falls under (as the person wrote it), when one does. */
  line?: string;
}

/**
 * The gate for an `ask_first` action (Work, ask before big steps): it runs
 * on its own only when the agent said, on the call itself, that it falls
 * under none of the person's lines (`ask_first: "none"`) and no floor
 * applies. Saying nothing asks; naming a line (or anything else) asks.
 */
export const askFirstCheck = (input: {
  /** A floor that asks whatever the agent says (mcpWriteAlwaysAsks). */
  alwaysAsks?: boolean;
  /** The call's `ask_first` value. */
  declared: string | undefined;
  /** The Ask me first lines in force. */
  lines: readonly string[];
}): AskFirstCheck => {
  const declared = input.declared?.trim() ?? "";
  const line = declared
    ? input.lines.find((item) => sameLine(item, declared))
    : undefined;
  if (input.alwaysAsks) {
    return { ask: true, ...(line ? { line } : {}) };
  }
  if (!declared) {
    return { ask: true };
  }
  if (sameLine(declared, ASK_FIRST_NONE)) {
    return { ask: false };
  }
  return { ask: true, line: line ?? declared };
};

/** Whether a gated call needs a person's yes, given the mode's decision. */
export const needsYes = (
  decision: GateDecision,
  check: () => AskFirstCheck
): boolean =>
  decision === "approval" || (decision === "ask_first" && check().ask);

/**
 * The tool result for an `ask_first` call that has to ask: names the lines
 * so the agent can say "none" on the call when none fits, or ask.
 */
export const askFirstRefusal = (
  what: string,
  lines: readonly string[],
  alwaysAsks = false
): string => {
  if (alwaysAsks) {
    return `${what} always needs a person's yes. Ask with request_approval, then wait.`;
  }
  const list = lines.length > 0 ? lines.join("; ") : "(empty)";
  return `${what} needs a person's yes unless it falls under none of their Ask me first lines (${list}). If none fits, call again with ask_first: "${ASK_FIRST_NONE}"; otherwise ask with request_approval, then wait.`;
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
    "you only propose: delegating and every step that changes something need a person's yes first. A tool that needs one says so; ask with request_approval, then wait.",
  acceptEdits:
    "you do the work on your own. A person says yes first to merges, workspace changes and anything on their Ask me first list; a tool that needs one says so. Ask with request_approval, then wait.",
  plan: "no side effects. delegate (except to read-only roles), message_worker to workers that can edit, open_pull_request, mark_pr_ready, merge_pull_request, MCP writes, workspace changes and update_role are refused. Workers run in their CLI's plan mode: they read and investigate but can't edit or commit. Investigate with reads and read-only roles, post the plan in one message, and ask a person to switch the thread's mode to carry it out.",
  bypassPermissions:
    "people turned approvals off: you proceed on your own and don't ask for confirmation. Thread approvals and roles' ask-first lists are off: delegate, open_pull_request, mark_pr_ready, merge_pull_request, MCP writes and workspace changes run directly, and request_approval is refused for every purpose except merge. Never ask before opening a PR or merging a clean one, and don't tell people you're waiting on them. The merge gate still asks a person in this mode: a PR that touches dependencies, lockfiles, migrations, CI config or root config, or is large, and a PR whose failing checks also fail on the base branch (pre-existing), need request_approval with purpose {kind: \"merge\", agent} (or request_human when the repository blocks merges on a red base), then wait with on approval. Still enforced: read-only roles' scope (they never push), and GitHub's facts (a draft PR must be marked ready first; a closed or merged PR can't merge). When CI fails because of the branch, have the worker fix it and merge once green; never record ci_scope to get around red CI yourself. Workspace changes that always need a person (privilege raises, destructive changes) still file their own approval.",
};

/** The rule text for the thread's permission (what permissionGate enforces). */
export const permissionModeRules = ({ mode }: ThreadPermission): string =>
  PERMISSION_MODE_RULES[mode];
