import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";
import { CLOSED_SIGNAL_DAYS, DAY_MS, SIGNAL_EVENT_DAYS } from "./retention";

// Shared model for signals (docs/signals-design.md): inbound events from
// webhooks and vendor integrations, stored, grouped by fingerprint, matched
// against the lead orchestrator's routing rules. Validators, caps, the
// normalized event, view types and the pure helpers used by ingestion
// (signalIngest.ts), the matcher (signalMatch.ts), vendor adapters
// (signalVendors/*) and the web app. Pure module: no Convex server imports,
// safe to import from schema.ts and from the browser.

// ---- Caps ---------------------------------------------------------------------

export const MAX_SOURCES = 50;
/** Raw request body accepted by the ingest routes (413 above). */
export const MAX_BODY_BYTES = 256 * 1024;
/** Events kept from one delivery (the rest are dropped). */
export const MAX_EVENTS_PER_DELIVERY = 20;
/** Raw payload kept on a `signalEvents` row. */
export const EVENT_EXCERPT_BYTES = 16 * 1024;
/** Raw payload kept on a `signals` row (latest occurrence). */
export const SIGNAL_EXCERPT_BYTES = 8 * 1024;
/** A new occurrence joins an open/acknowledged signal seen within this window. */
export const GROUP_WINDOW_MS = 24 * 60 * 60 * 1000;
/** `lastEventAt` on a source is patched at most this often. */
export const LAST_EVENT_THROTTLE_MS = 60 * 1000;
/** Generic webhook signature timestamp tolerance. */
export const SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000;
/** Retention (retention.ts): events (append-only log) and closed signals. */
export const EVENT_TTL_MS = SIGNAL_EVENT_DAYS * DAY_MS;
export const CLOSED_SIGNAL_TTL_MS = CLOSED_SIGNAL_DAYS * DAY_MS;
export const MAX_MATCH_CLAUSES = 8;
export const MAX_IN_VALUES = 20;
export const MAX_ATTRIBUTES = 40;

const TITLE_MAX = 300;
const SUMMARY_MAX = 2000;
const FIELD_MAX = 300;
const URL_MAX = 2000;
const ATTRIBUTE_KEY_MAX = 64;
const ATTRIBUTE_VALUE_MAX = 1000;
const CONFIG_KEYS_MAX = 20;
const CONFIG_VALUE_MAX = 500;

// ---- Sources -------------------------------------------------------------------

/** Where signals come from (one adapter per kind in signalVendors/). */
export const SIGNAL_SOURCE_KINDS = [
  "webhook",
  "posthog",
  "sentry",
  "github",
  "vercel",
  "linear",
  "grafana",
] as const;
export type SignalSourceKind = (typeof SIGNAL_SOURCE_KINDS)[number];

export const signalSourceKindValidator = v.union(
  v.literal("webhook"),
  v.literal("posthog"),
  v.literal("sentry"),
  v.literal("github"),
  v.literal("vercel"),
  v.literal("linear"),
  v.literal("grafana")
);

/** Display names per source kind. */
export const SOURCE_KIND_LABELS: Record<SignalSourceKind, string> = {
  webhook: "Webhook",
  posthog: "PostHog",
  sentry: "Sentry",
  github: "GitHub",
  vercel: "Vercel",
  linear: "Linear",
  grafana: "Grafana",
};

/**
 * Kinds whose signing secret the vendor generates; the user pastes it back
 * with `signalSources.setSigningSecret` (the source is `needs-setup` until then).
 */
export const VENDOR_SECRET_KINDS: readonly SignalSourceKind[] = ["sentry"];
/** Kinds connected with an API token (`connectPosthog`, `connectVercel`, `connectLinear`). */
export const AUTO_SETUP_KINDS: readonly SignalSourceKind[] = [
  "posthog",
  "vercel",
  "linear",
];

export const isSignalSourceKind = (value: string): value is SignalSourceKind =>
  (SIGNAL_SOURCE_KINDS as readonly string[]).includes(value);

export const sourceStatusValidator = v.union(
  v.literal("active"),
  v.literal("paused"),
  v.literal("needs-setup"),
  v.literal("error")
);
export type SourceStatus = Infer<typeof sourceStatusValidator>;

/**
 * `manual`: the user pastes our URL + secret into the vendor. `auto`: we
 * created the vendor webhook (PostHog, Vercel, Linear) with their API token;
 * `externalId` is the vendor's webhook/function id (teardown on remove).
 * `app`: app-level webhook (GitHub App), no per-source URL or secret.
 */
export const sourceSetupValidator = v.object({
  mode: v.union(v.literal("manual"), v.literal("auto"), v.literal("app")),
  externalId: v.optional(v.string()),
  error: v.optional(v.string()),
});
export type SourceSetup = Infer<typeof sourceSetupValidator>;

/** Vendor settings (PostHog host + projectId, Vercel teamId, ...), never secret. */
export const sourceConfigValidator = v.record(v.string(), v.string());
export type SourceConfig = Infer<typeof sourceConfigValidator>;

export const signalSourceFields = {
  organizationId: v.string(),
  kind: signalSourceKindValidator,
  name: v.string(),
  /** Unguessable id in the ingest URL `/signals/in/<publicId>`. */
  publicId: v.string(),
  status: sourceStatusValidator,
  setup: sourceSetupValidator,
  config: sourceConfigValidator,
  /** Last 4 characters of the signing secret (the secret is shown once). */
  secretHint: v.optional(v.string()),
  secretRotatedAt: v.optional(v.number()),
  lastEventAt: v.optional(v.number()),
  createdBy: v.string(),
};

/** Encrypted with integrationCrypto.encryptSecret. Never returned by public functions. */
export const signalSourceSecretFields = {
  organizationId: v.string(),
  sourceId: v.id("signalSources"),
  signingSecretEnc: v.string(),
  /** Vendor API token for auto-setup/teardown (PostHog, Vercel, Linear). */
  apiTokenEnc: v.optional(v.string()),
  /**
   * Instead of an API token: the OAuth integration connection whose token set
   * the source up (and removes it). Its tokens stay in integrationCredentials.
   */
  integrationConnectionId: v.optional(v.id("integrationConnections")),
  keyVersion: v.number(),
  /**
   * One-time reveal of a secret created by an agent (Handoff tools never put
   * a secret in a tool result): SHA-256 hex of the reveal token, and when it
   * stops working. Cleared once used.
   */
  revealTokenHash: v.optional(v.string()),
  revealExpiresAt: v.optional(v.number()),
};

// ---- Normalized events -----------------------------------------------------------

export const SEVERITIES = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
] as const;
export type Severity = (typeof SEVERITIES)[number];
export const severityValidator = v.union(
  v.literal("critical"),
  v.literal("high"),
  v.literal("medium"),
  v.literal("low"),
  v.literal("info")
);
/** Higher = more severe (`gte`/`lte` on severity compare ranks). */
export const SEVERITY_RANK: Record<Severity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};
export const isSeverity = (value: unknown): value is Severity =>
  typeof value === "string" &&
  (SEVERITIES as readonly string[]).includes(value);

/**
 * Canonical event kinds adapters emit (free-form strings are allowed, these
 * keep rules portable across vendors):
 * - `error`: an error-tracking issue (Sentry, PostHog). attributes: `issueId`,
 *   `status` (`new` | `regressed` | `spiking` | `reopened`), `count`.
 * - `ci.failed`: a failed CI run (GitHub `workflow_run`). attributes:
 *   `branch`, `workflow`, `event`, `runId`, `conclusion`.
 * - `deploy.failed`: a failed deployment (Vercel). attributes: `project`,
 *   `target` (`production` | `preview`), `deploymentId`.
 * - `issue`: human-filed work (Linear, labeled GitHub issues). attributes:
 *   `team`, `labels` (comma-separated), `priority`, `action`.
 * - `alert`: an infra alert (Grafana). attributes: `alertname`, `status`.
 * - `test`: synthetic events from `signalSources.sendTest`.
 * - `event`: default for generic webhooks without a `kind`.
 */
export const SIGNAL_KINDS = [
  "error",
  "ci.failed",
  "deploy.failed",
  "issue",
  "alert",
  "test",
  "event",
] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export const attributeValueValidator = v.union(
  v.string(),
  v.number(),
  v.boolean()
);
export type AttributeValue = Infer<typeof attributeValueValidator>;

export const normalizedEventFields = {
  kind: v.string(),
  title: v.string(),
  summary: v.optional(v.string()),
  severity: severityValidator,
  /** Grouping key within a source (same fingerprint = same signal). */
  fingerprint: v.string(),
  /** The vendor's id for the thing (issue id, deployment id, ...). */
  externalId: v.optional(v.string()),
  url: v.optional(v.string()),
  environment: v.optional(v.string()),
  /** What it is about: a service, project, page, file, ... */
  subject: v.optional(v.string()),
  /** `owner/name` when it concerns a repository. */
  repo: v.optional(v.string()),
  occurredAt: v.number(),
  attributes: v.record(v.string(), attributeValueValidator),
};
export const normalizedEventValidator = v.object(normalizedEventFields);
export type NormalizedEvent = Infer<typeof normalizedEventValidator>;

// ---- Signals -----------------------------------------------------------------------

export const signalStatusValidator = v.union(
  v.literal("open"),
  v.literal("acknowledged"),
  v.literal("ignored"),
  v.literal("resolved")
);
export type SignalStatus = Infer<typeof signalStatusValidator>;

/**
 * `pending`: waiting for a thread (no rule matched yet, or dispatch is
 * queued); `dispatched`: a thread was opened for it (`threadId`).
 */
export const dispatchValidator = v.union(
  v.literal("pending"),
  v.literal("dispatched"),
  v.literal("none")
);
export type Dispatch = Infer<typeof dispatchValidator>;

/** `queued` until `process` runs; then `created` (new signal) or `grouped`. */
export const eventStateValidator = v.union(
  v.literal("queued"),
  v.literal("created"),
  v.literal("grouped"),
  v.literal("dropped")
);
export type EventState = Infer<typeof eventStateValidator>;

// ---- Routing rules (shared with teamModel.ts) ----------------------------------------

/** Rule `source`: a source kind or `any`. teamModel.ts re-exports it. */
export const ruleSourceValidator = v.union(
  v.literal("webhook"),
  v.literal("sentry"),
  v.literal("posthog"),
  v.literal("github"),
  v.literal("vercel"),
  v.literal("linear"),
  v.literal("grafana"),
  v.literal("any")
);
export type RuleSource = Infer<typeof ruleSourceValidator>;

export const ruleActionValidator = v.union(
  v.literal("open-thread"),
  v.literal("ignore"),
  v.literal("notify"),
  v.literal("hand-off")
);
export type RuleAction = Infer<typeof ruleActionValidator>;

export const MATCH_FIELDS = [
  "kind",
  "severity",
  "environment",
  "title",
  "subject",
  "repo",
  "occurrences",
  "attr",
] as const;
export type MatchField = (typeof MATCH_FIELDS)[number];
export const matchFieldValidator = v.union(
  v.literal("kind"),
  v.literal("severity"),
  v.literal("environment"),
  v.literal("title"),
  v.literal("subject"),
  v.literal("repo"),
  v.literal("occurrences"),
  v.literal("attr")
);

export const MATCH_OPS = [
  "eq",
  "neq",
  "in",
  "contains",
  "gte",
  "lte",
  "exists",
] as const;
export type MatchOp = (typeof MATCH_OPS)[number];
export const matchOpValidator = v.union(
  v.literal("eq"),
  v.literal("neq"),
  v.literal("in"),
  v.literal("contains"),
  v.literal("gte"),
  v.literal("lte"),
  v.literal("exists")
);

/**
 * One condition. `key` names the attribute for `field: "attr"`. `value`:
 * string/number/boolean for eq/neq/contains/gte/lte, string[] for `in`, none
 * for `exists`. Text compares case-insensitively; `gte`/`lte` on `severity`
 * compare severity ranks (`severity gte high` = high or critical).
 */
export const matchClauseValidator = v.object({
  field: matchFieldValidator,
  key: v.optional(v.string()),
  op: matchOpValidator,
  value: v.optional(
    v.union(v.string(), v.number(), v.boolean(), v.array(v.string()))
  ),
});
export type MatchClause = Infer<typeof matchClauseValidator>;

/** Every clause must hold (max 8). An empty `all` matches everything. */
export const ruleMatchValidator = v.object({
  all: v.array(matchClauseValidator),
});
export type RuleMatch = Infer<typeof ruleMatchValidator>;

// ---- Decisions -------------------------------------------------------------------------

export const ruleSnapshotValidator = v.object({
  source: ruleSourceValidator,
  condition: v.string(),
  action: ruleActionValidator,
  match: v.optional(ruleMatchValidator),
});
export type RuleSnapshot = Infer<typeof ruleSnapshotValidator>;

/**
 * What routing decided for a signal. `matched`: the first of the lead's
 * enabled rules (by position) whose `match` holds; `unmatched`: none did, and
 * `candidateRuleIds` lists the lead's enabled rules for this source that have
 * no `match` (left for the future LLM orchestrator); `manual`: set by a person.
 */
export const decisionValidator = v.object({
  kind: v.union(
    v.literal("matched"),
    v.literal("unmatched"),
    v.literal("manual")
  ),
  ruleId: v.optional(v.id("orchestratorRules")),
  orchestratorId: v.optional(v.id("orchestrators")),
  action: v.optional(ruleActionValidator),
  assignRoleId: v.optional(v.id("agentRoles")),
  routeToOrchestratorId: v.optional(v.id("orchestrators")),
  ruleSnapshot: v.optional(ruleSnapshotValidator),
  candidateRuleIds: v.optional(v.array(v.id("orchestratorRules"))),
  decidedAt: v.number(),
});
export type Decision = Infer<typeof decisionValidator>;

export const signalFields = {
  organizationId: v.string(),
  sourceId: v.id("signalSources"),
  /** The source's kind (denormalized for the source filter). */
  source: signalSourceKindValidator,
  ...normalizedEventFields,
  firstSeenAt: v.number(),
  lastSeenAt: v.number(),
  occurrenceCount: v.number(),
  status: signalStatusValidator,
  statusChangedAt: v.optional(v.number()),
  statusChangedBy: v.optional(v.string()),
  /** Raw payload of the latest occurrence (8KB cap). */
  payloadExcerpt: v.string(),
  decision: decisionValidator,
  dispatch: dispatchValidator,
  /** The thread opened for it (threadDispatch.ts). */
  threadId: v.optional(v.id("threads")),
};

/** Append-only delivery log (TTL 7 days). */
export const signalEventFields = {
  organizationId: v.string(),
  sourceId: v.id("signalSources"),
  /** Vendor delivery id (dedupe); events of one delivery share it. */
  deliveryId: v.string(),
  /** Position within the delivery. */
  seq: v.number(),
  receivedAt: v.number(),
  normalized: normalizedEventValidator,
  /** Raw body (16KB cap). */
  payloadExcerpt: v.string(),
  signalId: v.optional(v.id("signals")),
  state: eventStateValidator,
  /** Sent by `signalSources.sendTest`. */
  test: v.optional(v.boolean()),
};

// ---- Views (what public functions return) ----------------------------------------------

const signalViewFields = {
  _id: v.id("signals"),
  _creationTime: v.number(),
  sourceId: v.id("signalSources"),
  source: signalSourceKindValidator,
  sourceName: v.string(),
  ...normalizedEventFields,
  firstSeenAt: v.number(),
  lastSeenAt: v.number(),
  occurrenceCount: v.number(),
  status: signalStatusValidator,
  statusChangedAt: v.optional(v.number()),
  statusChangedBy: v.optional(v.string()),
  decision: decisionValidator,
  dispatch: dispatchValidator,
  threadId: v.optional(v.id("threads")),
  /** Resolved / ignored: when it was closed (its `statusChangedAt`). */
  closedAt: v.optional(v.number()),
  /**
   * Resolved / ignored: when the retention sweep deletes it (last seen +
   * CLOSED_SIGNAL_DAYS; a closed signal isn't seen again).
   */
  deletesAt: v.optional(v.number()),
};
/** A row of `signals.list` (no payload). */
export const signalViewValidator = v.object(signalViewFields);
export type SignalView = Infer<typeof signalViewValidator>;

export const signalEventViewValidator = v.object({
  _id: v.id("signalEvents"),
  receivedAt: v.number(),
  deliveryId: v.string(),
  state: eventStateValidator,
  title: v.string(),
  severity: severityValidator,
  occurredAt: v.number(),
  test: v.optional(v.boolean()),
});
export type SignalEventView = Infer<typeof signalEventViewValidator>;

/** `signals.get`: the signal, its payload, recent events and resolved decision names. */
export const signalDetailValidator = v.object({
  ...signalViewFields,
  payloadExcerpt: v.string(),
  recentEvents: v.array(signalEventViewValidator),
  /** Display names for the decision's ids (absent when the row is gone). */
  decisionNames: v.object({
    orchestrator: v.optional(v.string()),
    assignRole: v.optional(v.string()),
    routeToOrchestrator: v.optional(v.string()),
  }),
});
export type SignalDetail = Infer<typeof signalDetailValidator>;

/** `signalSources.list` row. Secrets never leave the backend. */
export const signalSourceViewValidator = v.object({
  _id: v.id("signalSources"),
  _creationTime: v.number(),
  kind: signalSourceKindValidator,
  name: v.string(),
  status: sourceStatusValidator,
  setup: sourceSetupValidator,
  config: sourceConfigValidator,
  /** Ingest URL (null for app-level sources such as GitHub). */
  url: v.union(v.string(), v.null()),
  secretHint: v.optional(v.string()),
  secretRotatedAt: v.optional(v.number()),
  lastEventAt: v.optional(v.number()),
  createdBy: v.string(),
});
export type SignalSourceView = Infer<typeof signalSourceViewValidator>;

/** `signalSources.create` / `rotateSecret` result: the secret is shown once. */
export const createdSourceValidator = v.object({
  id: v.id("signalSources"),
  url: v.union(v.string(), v.null()),
  secret: v.union(v.string(), v.null()),
});
export type CreatedSource = Infer<typeof createdSourceValidator>;

/** `signals.stats`: counts are capped at `STATS_CAP` (`capped: true` when hit). */
export const signalStatsValidator = v.object({
  open: v.number(),
  acknowledged: v.number(),
  /** Open signals by severity. */
  openBySeverity: v.object({
    critical: v.number(),
    high: v.number(),
    medium: v.number(),
    low: v.number(),
    info: v.number(),
  }),
  /** Open signals no rule matched. */
  unmatchedOpen: v.number(),
  /** Signals waiting for the orchestrator runtime. */
  pendingDispatch: v.number(),
  sources: v.object({
    total: v.number(),
    active: v.number(),
    failing: v.number(),
  }),
  capped: v.boolean(),
});
export type SignalStats = Infer<typeof signalStatsValidator>;
export const STATS_CAP = 200;

/** `signalSources.sendTest` result: the HTTP status our ingest route answered. */
export const sendTestResultValidator = v.object({
  status: v.number(),
  body: v.string(),
});

// ---- Errors -------------------------------------------------------------------------------

export type SignalErrorCode =
  | "invalid"
  | "limit"
  | "not_found"
  | "rate_limited"
  | "unavailable";

/** User-facing error (ConvexError data survives prod redaction). */
export const signalError = (code: SignalErrorCode, message: string) =>
  new ConvexError({ code, message });

// ---- Pure helpers -----------------------------------------------------------------------

const encoder = new TextEncoder();

/** Truncates to at most `maxBytes` of UTF-8 (never splits a character). */
export const truncateUtf8 = (value: string, maxBytes: number): string => {
  if (encoder.encode(value).length <= maxBytes) {
    return value;
  }
  let low = 0;
  let high = value.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (encoder.encode(value.slice(0, mid)).length <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return value.slice(0, low);
};

const clip = (value: unknown, max: number): string | undefined => {
  if (typeof value !== "string") {
    return;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed.slice(0, max);
};

const ATTRIBUTE_KEY_INVALID = /[^A-Za-z0-9_.-]+/gu;
const LEADING_RESERVED = /^[_$]+/u;

/** A valid Convex record key (no leading `_`/`$`, safe characters), or null. */
export const attributeKey = (key: string): string | null => {
  const cleaned = key
    .replace(ATTRIBUTE_KEY_INVALID, "_")
    .replace(LEADING_RESERVED, "")
    .slice(0, ATTRIBUTE_KEY_MAX);
  return cleaned.length > 0 ? cleaned : null;
};

const cleanAttributes = (
  attributes: unknown
): Record<string, AttributeValue> => {
  const result: Record<string, AttributeValue> = {};
  if (typeof attributes !== "object" || attributes === null) {
    return result;
  }
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(attributes)) {
    if (count >= MAX_ATTRIBUTES) {
      break;
    }
    const key = attributeKey(rawKey);
    if (key === null || key in result) {
      continue;
    }
    if (typeof rawValue === "string") {
      result[key] = rawValue.slice(0, ATTRIBUTE_VALUE_MAX);
    } else if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
      result[key] = rawValue;
    } else if (typeof rawValue === "boolean") {
      result[key] = rawValue;
    } else {
      continue;
    }
    count += 1;
  }
  return result;
};

/**
 * Clamps an adapter's event to the stored limits (lengths, attribute keys and
 * count, a finite `occurredAt`). Ingestion runs every event through this, so
 * adapters may be loose.
 */
export const sanitizeEvent = (
  event: NormalizedEvent,
  now: number
): NormalizedEvent => {
  const occurredAt =
    Number.isFinite(event.occurredAt) && event.occurredAt > 0
      ? event.occurredAt
      : now;
  return {
    kind: clip(event.kind, FIELD_MAX)?.toLowerCase() ?? "event",
    title: clip(event.title, TITLE_MAX) ?? "Untitled event",
    summary: clip(event.summary, SUMMARY_MAX),
    severity: isSeverity(event.severity) ? event.severity : "medium",
    fingerprint: clip(event.fingerprint, FIELD_MAX) ?? "default",
    externalId: clip(event.externalId, FIELD_MAX),
    url: clip(event.url, URL_MAX),
    environment: clip(event.environment, FIELD_MAX)?.toLowerCase(),
    subject: clip(event.subject, FIELD_MAX),
    repo: clip(event.repo, FIELD_MAX),
    occurredAt,
    attributes: cleanAttributes(event.attributes),
  };
};

/** Validates source config from a client (string values, bounded). */
export const checkSourceConfig = (config: SourceConfig): SourceConfig => {
  const entries = Object.entries(config);
  if (entries.length > CONFIG_KEYS_MAX) {
    throw signalError("limit", `At most ${CONFIG_KEYS_MAX} settings.`);
  }
  return Object.fromEntries(
    entries.map(([key, value]) => [
      key,
      value.trim().slice(0, CONFIG_VALUE_MAX),
    ])
  );
};
