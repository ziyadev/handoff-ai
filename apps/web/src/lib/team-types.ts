import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { ContainerSize } from "@handoff/backend/convex/containerSizes";
import type { LiveHarnessId } from "@handoff/backend/convex/harnessProtocol";
import {
  isDesktopOnlyHarnessId,
  LIVE_HARNESS_IDS,
} from "@handoff/backend/convex/harnessProtocol";
import type {
  MatchClause,
  MatchField,
  MatchOp,
} from "@handoff/backend/convex/signalModel";
import { MATCH_FIELDS } from "@handoff/backend/convex/signalModel";
import type {
  AgentRoleView,
  ApprovalGate,
  OrchestratorIcon,
  RecallPolicy,
  RolePermission,
  RuleAction,
  SignalSource,
} from "@handoff/backend/convex/teamModel";
import { IS_DESKTOP } from "#/lib/desktop.ts";

// The team (orchestrators, agent roles, routing rules) as the web sees it:
// view types straight from the backend (packages/backend/convex/teamModel.ts)
// plus the labels the UI shows for each enum. See docs/team-data-model.md.

export type {
  MatchClause,
  MatchField,
  MatchOp,
  RuleMatch,
} from "@handoff/backend/convex/signalModel";
export type {
  AgentRolePatch,
  AgentRoleView,
  ApprovalGate,
  Escalation,
  OrchestratorDetail,
  OrchestratorIcon,
  OrchestratorPatch,
  OrchestratorView,
  RecallPolicy,
  RolePermission,
  RuleAction,
  RuleInput,
  RuleView,
  SignalSource,
} from "@handoff/backend/convex/teamModel";

export type OrchestratorId = Id<"orchestrators">;
export type AgentRoleId = Id<"agentRoles">;
export type RuleId = Id<"orchestratorRules">;

export type OrchestratorStatus = "online" | "paused";
export type EscalateTo = "lead" | "on-call";

/** Fields `agentRoles.create` takes (everything a role sheet edits). */
export type AgentRoleInput = Pick<
  AgentRoleView,
  | "approvals"
  | "budgetPerSessionUsd"
  | "harnessId"
  | "instructions"
  | "integrationIds"
  | "mark"
  | "modelId"
  | "name"
  | "orchestratorId"
  | "permission"
  | "purpose"
> & { containerSize?: ContainerSize };

/** Error codes the team mutations throw (`ConvexError({ code, message })`). */
export type TeamErrorCode =
  | "conflict"
  | "invalid"
  | "limit"
  | "not_found"
  | "rate_limited";

// ---- Harnesses --------------------------------------------------------------------

/** Harnesses a role can run on: the live ones (Codex is parked). */
export type RoleHarnessId = LiveHarnessId;
/** Codex and Google run only on the desktop app (the computer's logins). */
export const roleHarnessIds: readonly RoleHarnessId[] = IS_DESKTOP
  ? LIVE_HARNESS_IDS
  : LIVE_HARNESS_IDS.filter((id) => !isDesktopOnlyHarnessId(id));

// ---- Roles ---------------------------------------------------------------------------

/** Integrations a role can be allowed to call (MCP servers). */
export type RoleIntegration = "sentry" | "posthog" | "clickhouse" | "github";

export const integrationInfo: Record<
  RoleIntegration,
  { description: string; label: string }
> = {
  sentry: {
    label: "Sentry",
    description: "Read issues, events, stack traces and releases.",
  },
  posthog: {
    label: "PostHog",
    description: "Query funnels, trends and session recordings.",
  },
  clickhouse: {
    label: "ClickHouse",
    description: "Run read-only SQL against the analytics warehouse.",
  },
  github: {
    label: "GitHub",
    description: "Read code, issues, checks and pull requests.",
  },
};

/** The desktop app works on local folders: no GitHub tool there. */
export const roleIntegrations = (
  Object.keys(integrationInfo) as RoleIntegration[]
).filter((key) => !(IS_DESKTOP && key === "github"));

/** Label for a stored integration id (unknown ids show as-is). */
export const integrationLabel = (id: string): string =>
  integrationInfo[id as RoleIntegration]?.label ?? id;

const cloudPermissionInfo: Record<
  RolePermission,
  { description: string; label: string }
> = {
  "read-only": {
    label: "Read-only",
    description: "Reads code and data. Never writes to the repo.",
  },
  "edit-code": {
    label: "Can edit code",
    description: "Edits files and runs tests in its sandbox. No pushes.",
  },
  "open-prs": {
    label: "Can open PRs",
    description: "Pushes a branch and opens a draft pull request.",
  },
};

/**
 * Desktop app: folders have no pull requests, so "open-prs" works like
 * "edit-code" there. A git folder gets the worker's branch (merged once a
 * person approves); a plain folder is changed in place.
 */
const desktopPermissionInfo: Record<
  RolePermission,
  { description: string; label: string }
> = {
  "read-only": {
    label: "Read-only",
    description:
      "Reads your files and runs read-only commands. Never changes files.",
  },
  "edit-code": {
    label: "Can edit code",
    description:
      "Edits and runs tests. Works on its own branch in a git folder, or changes a plain folder directly.",
  },
  "open-prs": {
    label: "Can edit code",
    description:
      "Edits and runs tests. Works on its own branch in a git folder, or changes a plain folder directly.",
  },
};

export const permissionInfo = IS_DESKTOP
  ? desktopPermissionInfo
  : cloudPermissionInfo;

export const permissionLevels = (
  Object.keys(permissionInfo) as RolePermission[]
).filter((level) => !(IS_DESKTOP && level === "open-prs"));

export const approvalInfo: Record<
  ApprovalGate,
  { description: string; label: string }
> = {
  migrations: {
    label: "Database migrations",
    description: "Stops and asks before writing or running a schema migration.",
  },
  "prod-queries": {
    label: "Production queries",
    description: "Stops and asks before querying production data stores.",
  },
  "pr-ready": {
    label: "Marking a PR ready",
    description: "Keep PRs in draft until a human approves.",
  },
};

/** The desktop app has no pull requests, so no PR gate there. */
export const approvalGates = (
  Object.keys(approvalInfo) as ApprovalGate[]
).filter((gate) => !(IS_DESKTOP && gate === "pr-ready"));

/** `"new"` in `?role=` opens the sheet for a blank role. */
export const NEW_ROLE_ID = "new";

/** Defaults for a blank role on `orchestratorId`'s team. */
export const emptyRoleInput = (
  orchestratorId: OrchestratorId
): AgentRoleInput => ({
  orchestratorId,
  name: "",
  purpose: "",
  instructions: "",
  harnessId: "claude-code",
  modelId: "claude-sonnet-5-5",
  integrationIds: IS_DESKTOP ? [] : ["github"],
  permission: "read-only",
  budgetPerSessionUsd: 2,
  approvals: IS_DESKTOP ? [] : ["pr-ready"],
});

// ---- Orchestrators ---------------------------------------------------------------------

export const sourceLabel: Record<SignalSource, string> = {
  any: "Any source",
  sentry: "Sentry",
  posthog: "PostHog",
  github: "GitHub",
  vercel: "Vercel",
  linear: "Linear",
  grafana: "Grafana",
  webhook: "Webhook",
};

export const signalSources = Object.keys(sourceLabel) as SignalSource[];

// ---- Rule conditions (`match`, checked by the backend at ingest) ---------------------

export const matchFieldLabel: Record<MatchField, string> = {
  kind: "Kind",
  severity: "Severity",
  environment: "Environment",
  title: "Title",
  subject: "Subject",
  repo: "Repository",
  occurrences: "Occurrences",
  attr: "Attribute",
};

export const matchFields: readonly MatchField[] = MATCH_FIELDS;

export const matchOpLabel: Record<MatchOp, string> = {
  eq: "is",
  neq: "is not",
  in: "is one of",
  contains: "contains",
  gte: "at least",
  lte: "at most",
  exists: "is set",
};

const TEXT_OPS: readonly MatchOp[] = ["eq", "neq", "in", "contains", "exists"];

/** Operators that make sense for each field. */
export const matchOpsFor: Record<MatchField, readonly MatchOp[]> = {
  kind: ["eq", "neq", "in"],
  severity: ["gte", "lte", "eq", "neq", "in"],
  environment: TEXT_OPS,
  title: ["contains", "eq", "neq"],
  subject: TEXT_OPS,
  repo: TEXT_OPS,
  occurrences: ["gte", "lte", "eq"],
  attr: [...TEXT_OPS, "gte", "lte"],
};

export { MAX_MATCH_CLAUSES } from "@handoff/backend/convex/signalModel";

const valueText = (value: MatchClause["value"]): string => {
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  return value === undefined ? "" : String(value);
};

/** `severity at least high`, `attr.labels contains bug`, `repo is set`. */
export const clauseText = (clause: MatchClause): string => {
  const field =
    clause.field === "attr" ? `attr.${clause.key ?? "?"}` : clause.field;
  const op = matchOpLabel[clause.op];
  return clause.op === "exists"
    ? `${field} ${op}`
    : `${field} ${op} ${valueText(clause.value)}`;
};

export const actionLabel: Record<RuleAction, string> = {
  "open-thread": "Open thread",
  ignore: "Ignore",
  notify: "Notify on-call",
  "hand-off": "Hand off",
};

export const ruleActions = Object.keys(actionLabel) as RuleAction[];

/** When the lead pulls a hand-off back from a specialist on its own. */
export const recallPolicyLabel: Record<RecallPolicy, string> = {
  "over-budget": "It goes over its hand-off cap",
  stalled: "No report after 30 minutes",
  manual: "Only when someone asks",
};

export const recallPolicies = Object.keys(recallPolicyLabel) as RecallPolicy[];

/** Icons a specialist can store ("logo" is the lead's). Marks replaced them. */
export type SpecialistIcon = Exclude<OrchestratorIcon, "logo">;

export const orchestratorStatusLabel: Record<OrchestratorStatus, string> = {
  online: "Online",
  paused: "Paused",
};
