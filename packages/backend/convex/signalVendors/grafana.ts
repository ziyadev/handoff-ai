import type { NormalizedEvent } from "../signalModel";
import {
  MAX_EVENTS_PER_DELIVERY,
  SIGNATURE_TOLERANCE_MS,
} from "../signalModel";
import { attributes, firstOf, levelSeverity } from "./normalize";
import type { JsonRecord } from "./shared";
import {
  asRecord,
  asString,
  asTimestamp,
  hmacHex,
  stableHash,
  timingSafeEqual,
  verifyBearer,
} from "./shared";
import type { VendorAdapter, VendorRequest, VerifyResult } from "./types";
import { NormalizeError } from "./types";

// Grafana Alerting webhook contact point (manual: paste our URL, and either
// set our secret as the HMAC signature secret with timestamp header
// `X-Grafana-Alerting-Timestamp`, or as Authorization credentials, scheme
// Bearer). HMAC: `X-Grafana-Alerting-Signature` = hex HMAC-SHA256 of
// `<timestamp>:<body>` (of the body alone when no timestamp header is set);
// the timestamp (unix seconds) must be within 5 minutes.
// One event per firing alert (`alerts[]`, resolved ones are dropped),
// grouped by the alert's `fingerprint` (labels hash). Grafana has no
// delivery id: timestamp + body hash.

export const GRAFANA_SIGNATURE_HEADER = "x-grafana-alerting-signature";
export const GRAFANA_TIMESTAMP_HEADER = "x-grafana-alerting-timestamp";

export const verifyGrafana = async (
  request: Pick<VendorRequest, "body" | "headers">,
  secret: string,
  now: number
): Promise<VerifyResult> => {
  const signature = request.headers.get(GRAFANA_SIGNATURE_HEADER);
  if (signature === null) {
    return verifyBearer(request.headers, secret);
  }
  const timestamp = request.headers.get(GRAFANA_TIMESTAMP_HEADER)?.trim();
  if (timestamp) {
    const seconds = Number(timestamp);
    if (!Number.isFinite(seconds)) {
      return { ok: false, reason: "Malformed timestamp header." };
    }
    if (Math.abs(now - seconds * 1000) > SIGNATURE_TOLERANCE_MS) {
      return { ok: false, reason: "Signature timestamp out of tolerance." };
    }
  }
  const expected = await hmacHex(
    "SHA-256",
    secret,
    timestamp ? `${timestamp}:${request.body}` : request.body
  );
  return (await timingSafeEqual(signature.trim().toLowerCase(), expected))
    ? { ok: true }
    : { ok: false, reason: "Invalid signature." };
};

const stringMap = (value: unknown): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(asRecord(value) ?? {})) {
    const text = asString(item);
    if (text !== undefined) {
      result[key] = text;
    }
  }
  return result;
};

const alertEvent = (
  alert: JsonRecord,
  payload: JsonRecord,
  now: number
): NormalizedEvent => {
  const labels = {
    ...stringMap(payload.commonLabels),
    ...stringMap(alert.labels),
  };
  const annotations = {
    ...stringMap(payload.commonAnnotations),
    ...stringMap(alert.annotations),
  };
  const alertname = labels.alertname ?? "Grafana alert";
  const { summary } = annotations;
  const fingerprint =
    asString(alert.fingerprint) ??
    stableHash(JSON.stringify(Object.entries(labels).sort()));
  return {
    kind: "alert",
    title: summary ? `${alertname}: ${summary}` : alertname,
    summary: firstOf(annotations.description, annotations.message),
    severity: levelSeverity(firstOf(labels.severity, labels.priority), "high"),
    fingerprint: `alert:${fingerprint}`,
    externalId: asString(alert.fingerprint),
    url: firstOf(
      asString(alert.panelURL),
      asString(alert.dashboardURL),
      asString(alert.generatorURL)
    ),
    environment: firstOf(labels.env, labels.environment),
    subject: firstOf(
      labels.service,
      labels.job,
      labels.instance,
      labels.grafana_folder
    ),
    occurredAt: asTimestamp(alert.startsAt) ?? now,
    attributes: attributes({
      alertname,
      status: asString(alert.status),
      folder: labels.grafana_folder,
      receiver: asString(payload.receiver),
      ruleUrl: asString(alert.generatorURL),
      ...Object.fromEntries(
        Object.entries(labels)
          .filter(([key]) => key !== "alertname" && key !== "grafana_folder")
          .slice(0, 10)
          .map(([key, value]) => [`label.${key}`, value])
      ),
    }),
  };
};

export const normalizeGrafana = (
  payload: unknown,
  now: number
): NormalizedEvent[] => {
  const record = asRecord(payload);
  if (!(record && Array.isArray(record.alerts))) {
    throw new NormalizeError("Expected a Grafana alert body with `alerts`.");
  }
  return record.alerts
    .map((alert) => asRecord(alert))
    .filter(
      (alert): alert is JsonRecord =>
        alert !== null && asString(alert.status) === "firing"
    )
    .slice(0, MAX_EVENTS_PER_DELIVERY)
    .map((alert) => alertEvent(alert, record, now));
};

export const grafanaAdapter: VendorAdapter = {
  kind: "grafana",
  verify: verifyGrafana,
  normalize: (payload, _request, now) => normalizeGrafana(payload, now),
  deliveryId: (request) =>
    `${request.headers.get(GRAFANA_TIMESTAMP_HEADER)?.trim() ?? ""}:${stableHash(request.body)}`,
};
