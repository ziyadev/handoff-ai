import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type {
  AttributeValue,
  Decision,
  MatchClause,
  NormalizedEvent,
  RuleMatch,
  SignalSourceKind,
} from "./signalModel";
import {
  isSeverity,
  MATCH_FIELDS,
  MAX_IN_VALUES,
  MAX_MATCH_CLAUSES,
  SEVERITY_RANK,
  signalError,
} from "./signalModel";
import { findLead, orchestratorRules } from "./teamModel";

// Routing: the lead orchestrator's enabled rules for the signal's source (or
// `any`), by position; the first rule whose `match` holds wins. Rules without
// `match` never auto-match; they're recorded as `candidateRuleIds` for the
// future LLM orchestrator. Evaluation is pure (`matchesRule`), so it's unit
// tested without a database. No regex: text ops are eq/neq/in/contains.

const VALUE_MAX = 300;
const KEY_MAX = 64;

/** What a rule sees: the normalized event plus the group's occurrence count. */
export interface MatchSubject {
  event: NormalizedEvent;
  occurrences: number;
}

type FieldValue = AttributeValue | undefined;

const fieldValue = (
  clause: MatchClause,
  { event, occurrences }: MatchSubject
): FieldValue => {
  switch (clause.field) {
    case "occurrences":
      return occurrences;
    case "attr":
      return clause.key === undefined
        ? undefined
        : event.attributes[clause.key];
    default:
      return event[clause.field];
  }
};

const lower = (value: AttributeValue): string => String(value).toLowerCase();

const asNumber = (value: AttributeValue): number | null => {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

/** Number for ordered comparison (`severity` compares by rank). */
const ordinal = (
  field: MatchClause["field"],
  value: AttributeValue
): number | null => {
  if (field === "severity") {
    const text = lower(value);
    return isSeverity(text) ? SEVERITY_RANK[text] : null;
  }
  return asNumber(value);
};

const compare = (
  clause: MatchClause,
  actual: AttributeValue,
  direction: "gte" | "lte"
): boolean => {
  const expected = clause.value;
  if (expected === undefined || Array.isArray(expected)) {
    return false;
  }
  const left = ordinal(clause.field, actual);
  const right = ordinal(clause.field, expected);
  if (left === null || right === null) {
    return false;
  }
  return direction === "gte" ? left >= right : left <= right;
};

const equals = (actual: AttributeValue, expected: AttributeValue) =>
  lower(actual) === lower(expected);

/** Whether one clause holds for the subject. */
export const matchesClause = (
  clause: MatchClause,
  subject: MatchSubject
): boolean => {
  const actual = fieldValue(clause, subject);
  if (clause.op === "exists") {
    return actual !== undefined && actual !== "";
  }
  if (actual === undefined) {
    // Absent fields only satisfy `neq`.
    return clause.op === "neq";
  }
  const expected = clause.value;
  switch (clause.op) {
    case "eq":
      return (
        expected !== undefined &&
        !Array.isArray(expected) &&
        equals(actual, expected)
      );
    case "neq":
      return (
        expected === undefined ||
        Array.isArray(expected) ||
        !equals(actual, expected)
      );
    case "in":
      return (
        Array.isArray(expected) && expected.some((item) => equals(actual, item))
      );
    case "contains":
      return (
        expected !== undefined &&
        !Array.isArray(expected) &&
        lower(actual).includes(lower(expected))
      );
    case "gte":
      return compare(clause, actual, "gte");
    default:
      return compare(clause, actual, "lte");
  }
};

/** Every clause holds (an empty `all` matches everything). */
export const matchesRule = (match: RuleMatch, subject: MatchSubject): boolean =>
  match.all.every((clause) => matchesClause(clause, subject));

const checkClauseValue = (
  clause: MatchClause,
  key: string | undefined
): MatchClause => {
  const { value } = clause;
  if (clause.op === "in") {
    if (!Array.isArray(value) || value.length === 0) {
      throw signalError("invalid", "`in` needs a list of values.");
    }
    if (value.length > MAX_IN_VALUES) {
      throw signalError("limit", `At most ${MAX_IN_VALUES} values.`);
    }
    return {
      field: clause.field,
      key,
      op: clause.op,
      value: value.map((item) => item.slice(0, VALUE_MAX)),
    };
  }
  if (value === undefined || Array.isArray(value)) {
    throw signalError("invalid", "This condition needs a single value.");
  }
  return {
    field: clause.field,
    key,
    op: clause.op,
    value: typeof value === "string" ? value.slice(0, VALUE_MAX) : value,
  };
};

const checkClause = (clause: MatchClause): MatchClause => {
  if (!MATCH_FIELDS.includes(clause.field)) {
    throw signalError("invalid", "Unknown condition field.");
  }
  const key =
    clause.field === "attr" ? clause.key?.trim().slice(0, KEY_MAX) : undefined;
  if (clause.field === "attr" && !key) {
    throw signalError("invalid", "Attribute conditions need a key.");
  }
  if (clause.op === "exists") {
    return { field: clause.field, key, op: clause.op };
  }
  return checkClauseValue(clause, key);
};

/** Validates a client-supplied `match` (orchestrators.update). */
export const checkMatch = (
  match: RuleMatch | undefined
): RuleMatch | undefined => {
  if (match === undefined) {
    return;
  }
  if (match.all.length > MAX_MATCH_CLAUSES) {
    throw signalError(
      "limit",
      `A rule can have up to ${MAX_MATCH_CLAUSES} conditions.`
    );
  }
  return { all: match.all.map(checkClause) };
};

/** Rules that apply to a source kind, in position order. */
export const applicableRules = (
  rules: readonly Doc<"orchestratorRules">[],
  source: SignalSourceKind
): Doc<"orchestratorRules">[] =>
  rules
    .filter(
      (rule) =>
        rule.enabled &&
        rule.archivedAt === undefined &&
        (rule.source === "any" || rule.source === source)
    )
    .sort((a, b) => a.position - b.position);

/** Pure decision over the lead's rules (first match wins). */
export const decideWithRules = (
  rules: readonly Doc<"orchestratorRules">[],
  source: SignalSourceKind,
  subject: MatchSubject,
  now: number
): Decision => {
  const applicable = applicableRules(rules, source);
  const winner = applicable.find(
    (rule) => rule.match !== undefined && matchesRule(rule.match, subject)
  );
  if (winner) {
    return {
      kind: "matched",
      ruleId: winner._id,
      orchestratorId: winner.orchestratorId,
      action: winner.action,
      assignRoleId: winner.assignRoleId,
      routeToOrchestratorId: winner.routeToOrchestratorId,
      ruleSnapshot: {
        source: winner.source,
        condition: winner.condition,
        action: winner.action,
        match: winner.match,
      },
      decidedAt: now,
    };
  }
  return {
    kind: "unmatched",
    candidateRuleIds: applicable
      .filter((rule) => rule.match === undefined)
      .map((rule) => rule._id),
    decidedAt: now,
  };
};

/** Routing decision for a signal of `source` in the workspace. */
export const decide = async (
  ctx: QueryCtx | MutationCtx,
  organizationId: string,
  source: SignalSourceKind,
  subject: MatchSubject,
  now: number
): Promise<Decision> => {
  const lead = await findLead(ctx, organizationId);
  if (!lead || lead.archivedAt !== undefined) {
    return { kind: "unmatched", candidateRuleIds: [], decidedAt: now };
  }
  const rules = await orchestratorRules(ctx, lead._id);
  return decideWithRules(rules, source, subject, now);
};
