import type { NormalizedEvent } from "../signalModel";
import { attributes, firstOf, levelSeverity, numeric } from "./normalize";
import type { JsonRecord } from "./shared";
import { asRecord, asString, asTimestamp, verifyBodyHmac } from "./shared";
import type { VendorAdapter, VendorRequest } from "./types";
import { NormalizeError } from "./types";

// Sentry internal integration webhooks (manual: the user creates an internal
// integration with our URL as Webhook URL and pastes its Client Secret).
// `Sentry-Hook-Signature` = hex HMAC-SHA256 of the raw body keyed by the
// Client Secret; `Request-ID` is the delivery id; `Sentry-Hook-Resource`
// names the payload: `issue` (created / unresolved), `event_alert` (an alert
// rule's "send a notification via <integration>" action), `metric_alert`
// (critical / warning), `error` (every error event). Others (installation,
// comment, seer, ...) are acknowledged and dropped.

const ISSUE_STATUS: Record<string, string> = {
  created: "new",
  unresolved: "reopened",
};

const tagValue = (tags: unknown, name: string): string | undefined => {
  if (!Array.isArray(tags)) {
    return;
  }
  for (const tag of tags) {
    if (Array.isArray(tag) && tag[0] === name) {
      return asString(tag[1]);
    }
    const record = asRecord(tag);
    if (record && record.key === name) {
      return asString(record.value);
    }
  }
};

const projectName = (project: unknown): string | undefined => {
  const record = asRecord(project);
  return record
    ? firstOf(asString(record.slug), asString(record.name))
    : undefined;
};

const issueEvent = (
  issue: JsonRecord,
  status: string,
  now: number
): NormalizedEvent => {
  const id = asString(issue.id);
  const title = asString(issue.title) ?? "Sentry issue";
  return {
    kind: "error",
    title,
    summary: asString(issue.culprit),
    severity: levelSeverity(asString(issue.level), "high"),
    fingerprint: `issue:${id ?? title}`,
    externalId: id,
    url: asString(issue.web_url),
    subject: projectName(issue.project),
    occurredAt:
      asTimestamp(issue.lastSeen) ?? asTimestamp(issue.firstSeen) ?? now,
    attributes: attributes({
      issueId: id,
      status,
      shortId: asString(issue.shortId),
      count: numeric(issue.count),
      platform: asString(issue.platform),
      priority: asString(issue.priority),
    }),
  };
};

/** `event_alert` and `error` share the event shape. */
const errorEvent = (
  event: JsonRecord,
  status: string,
  now: number,
  rule?: string
): NormalizedEvent => {
  const issueId = asString(event.issue_id);
  const title = asString(event.title) ?? "Sentry event";
  return {
    kind: "error",
    title,
    summary: asString(event.culprit),
    severity: levelSeverity(asString(event.level), "high"),
    fingerprint: `issue:${issueId ?? asString(event.event_id) ?? title}`,
    externalId: issueId,
    url: asString(event.web_url),
    environment: firstOf(
      asString(event.environment),
      tagValue(event.tags, "environment")
    ),
    subject: projectName(event.project) ?? tagValue(event.tags, "server_name"),
    occurredAt:
      asTimestamp(event.datetime) ?? asTimestamp(event.timestamp) ?? now,
    attributes: attributes({
      issueId,
      status,
      eventId: asString(event.event_id),
      release: firstOf(
        asString(event.release),
        tagValue(event.tags, "release")
      ),
      platform: asString(event.platform),
      rule,
    }),
  };
};

const METRIC_SEVERITY = { critical: "critical", warning: "medium" } as const;

const metricAlertEvent = (
  data: JsonRecord,
  action: "critical" | "warning",
  now: number
): NormalizedEvent => {
  const alert = asRecord(data.metric_alert) ?? {};
  const rule = asRecord(alert.alert_rule) ?? {};
  const ruleId = firstOf(asString(rule.id), asString(alert.id));
  const title =
    firstOf(
      asString(data.description_title),
      asString(rule.name),
      asString(alert.title)
    ) ?? "Sentry metric alert";
  return {
    kind: "alert",
    title,
    summary: asString(data.description_text),
    severity: METRIC_SEVERITY[action],
    fingerprint: `metric_alert:${ruleId ?? title}`,
    externalId: asString(alert.id),
    url: asString(data.web_url),
    environment: asString(rule.environment),
    occurredAt: asTimestamp(alert.date_started) ?? now,
    attributes: attributes({
      alertname: asString(rule.name),
      status: action,
      ruleId,
    }),
  };
};

type ResourceHandler = (
  data: JsonRecord,
  action: string,
  now: number
) => NormalizedEvent[];

const RESOURCE_HANDLERS: Record<string, ResourceHandler> = {
  issue: (data, action, now) => {
    const status = ISSUE_STATUS[action];
    const issue = asRecord(data.issue);
    return status && issue ? [issueEvent(issue, status, now)] : [];
  },
  event_alert: (data, _action, now) => {
    const event = asRecord(data.event);
    return event
      ? [errorEvent(event, "alert", now, asString(data.triggered_rule))]
      : [];
  },
  metric_alert: (data, action, now) =>
    action === "critical" || action === "warning"
      ? [metricAlertEvent(data, action, now)]
      : [],
  error: (data, action, now) => {
    const error = asRecord(data.error);
    return action === "created" && error
      ? [errorEvent(error, "event", now)]
      : [];
  },
};

/** The `Sentry-Hook-Resource` header, else guessed from the body. */
const resourceOf = (headers: Headers, data: JsonRecord): string => {
  const header = headers.get("sentry-hook-resource")?.trim();
  if (header) {
    return header;
  }
  if (data.issue) {
    return "issue";
  }
  return data.triggered_rule ? "event_alert" : "";
};

export const normalizeSentry = (
  payload: unknown,
  request: Pick<VendorRequest, "headers">,
  now: number
): NormalizedEvent[] => {
  const record = asRecord(payload);
  const data = asRecord(record?.data);
  if (!(record && data)) {
    throw new NormalizeError("Expected a Sentry webhook body with `data`.");
  }
  const handler = RESOURCE_HANDLERS[resourceOf(request.headers, data)];
  return handler ? handler(data, asString(record.action) ?? "", now) : [];
};

export const sentryAdapter: VendorAdapter = {
  kind: "sentry",
  verify: (request, secret) =>
    verifyBodyHmac(
      "SHA-256",
      secret,
      request.body,
      request.headers.get("sentry-hook-signature")
    ),
  normalize: (payload, request, now) => normalizeSentry(payload, request, now),
  deliveryId: (request) => request.headers.get("request-id")?.trim() || null,
};
