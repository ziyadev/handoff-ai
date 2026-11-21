import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { LiveHarnessId } from "@handoff/backend/convex/harnessProtocol";
import { LIVE_HARNESS_IDS } from "@handoff/backend/convex/harnessProtocol";
import type {
  MatchClause,
  MatchField,
  MatchOp,
} from "@handoff/backend/convex/signalModel";
import { MATCH_FIELDS } from "@handoff/backend/convex/signalModel";
import type {
  AgentRoleView,
  ApprovalGate,
  Autonomy,
  RecallPolicy,
  RolePermission,
  RuleAction,
  SignalSource,
} from "@handoff/backend/convex/teamModel";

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
  Autonomy,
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
  | "modelId"
  | "name"
  | "orchestratorId"
  | "permission"
  | "purpose"
>;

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
export const roleHarnessIds: readonly RoleHarnessId[] = LIVE_HARNESS_IDS;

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

export const roleIntegrations = Object.keys(
  integrationInfo
) as RoleIntegration[];

/** Label for a stored integration id (unknown ids show as-is). */
export const integrationLabel = (id: string): string =>
  integrationInfo[id as RoleIntegration]?.label ?? id;

export const permissionInfo: Record<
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

export const permissionLevels = Object.keys(permissionInfo) as RolePermission[];

export const approvalInfo: Record<
  ApprovalGate,
  { description: string; label: string }
> = {
  migrations: {
    label: "Database migrations",
    description: "Pause before writing or running a schema migration.",
  },
  "prod-queries": {
    label: "Production queries",
    description: "Pause before querying production data stores.",
  },
  "pr-ready": {
    label: "Marking a PR ready",
    description: "Keep PRs in draft until a human approves.",
  },
};

export const approvalGates = Object.keys(approvalInfo) as ApprovalGate[];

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
  integrationIds: ["github"],
  permission: "read-only",
  budgetPerSessionUsd: 2,
  approvals: ["pr-ready"],
});

// ---- Orchestrators ---------------------------------------------------------------------

export const autonomyInfo: Record<
  Autonomy,
  { description: string; example: string; label: string }
> = {
  suggest: {
    label: "Suggest only",
    description: "Triages signals and drafts a plan. People start every run.",
    example: "Posts “I'd open a thread and send Investigator” and waits.",
  },
  ask: {
    label: "Ask before acting",
    description:
      "Opens threads on its own, but asks before starting worker sessions.",
    example: "Opens HND-91 and asks the on-call to approve the plan.",
  },
  autonomous: {
    label: "Fully autonomous",
    description:
      "Opens threads and delegates within budget. Approval gates still apply.",
    example: "Opens HND-91, starts Investigator, then Fixer once it reports.",
  },
};

export const autonomyLevels = Object.keys(autonomyInfo) as Autonomy[];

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

/** Icons a specialist can pick ("logo" is reserved for the lead). */
export const specialistIcons = [
  "shield",
  "rocket",
  "flask",
  "radar",
  "wrench",
  "database",
] as const;
export type SpecialistIcon = (typeof specialistIcons)[number];

export const orchestratorStatusLabel: Record<OrchestratorStatus, string> = {
  online: "Online",
  paused: "Paused",
};

/** Models an orchestrator runs on (via API, inside Handoff). */
export const orchestratorModels = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", provider: "anthropic" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "openai" },
  { id: "gemini-4-neon", name: "Gemini 4 Neon", provider: "google" },
] as const;
