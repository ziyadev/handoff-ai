import type { AttributeValue, NormalizedEvent } from "../signalModel";
import {
  isSeverity,
  MAX_EVENTS_PER_DELIVERY,
  SIGNATURE_TOLERANCE_MS,
} from "../signalModel";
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

// Generic webhook: anything that can POST JSON. Auth is either
// `Authorization: Bearer <secret>` or
// `X-Handoff-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`
// within 5 minutes. Body: one event, an array of events or `{ events: [...] }`:
//   { title, kind?, summary?, severity?, fingerprint?, externalId?, url?,
//     environment?, subject?, repo?, occurredAt?, attributes? }
// Dedupe: `Idempotency-Key` header. Grouping: `fingerprint`, else
// hash(kind + title).

export const SIGNATURE_HEADER = "x-handoff-signature";
export const IDEMPOTENCY_HEADER = "idempotency-key";
const SIGNATURE_PART = /^\s*(?<name>t|v1)=(?<value>.+?)\s*$/u;
const DELIVERY_ID_MAX = 200;

/** `t=<unix>,v1=<hex>` header value for `body` (also used by sendTest and tests). */
export const signWebhookBody = async (
  secret: string,
  body: string,
  nowMs: number
): Promise<string> => {
  const timestamp = Math.floor(nowMs / 1000);
  const digest = await hmacHex("SHA-256", secret, `${timestamp}.${body}`);
  return `t=${timestamp},v1=${digest}`;
};

const parseSignature = (header: string) => {
  const parts = new Map<string, string>();
  for (const part of header.split(",")) {
    const match = SIGNATURE_PART.exec(part);
    const { name, value } = match?.groups ?? {};
    if (name && value) {
      parts.set(name, value);
    }
  }
  return { timestamp: Number(parts.get("t")), digest: parts.get("v1") };
};

export const verifyWebhookSignature = async (
  request: VendorRequest,
  secret: string,
  now: number
): Promise<VerifyResult> => {
  const header = request.headers.get(SIGNATURE_HEADER);
  if (header === null) {
    return verifyBearer(request.headers, secret);
  }
  const { timestamp, digest } = parseSignature(header);
  if (!(Number.isFinite(timestamp) && digest)) {
    return { ok: false, reason: "Malformed signature header." };
  }
  if (Math.abs(now - timestamp * 1000) > SIGNATURE_TOLERANCE_MS) {
    return { ok: false, reason: "Signature timestamp out of tolerance." };
  }
  const expected = await hmacHex(
    "SHA-256",
    secret,
    `${timestamp}.${request.body}`
  );
  return (await timingSafeEqual(digest.toLowerCase(), expected))
    ? { ok: true }
    : { ok: false, reason: "Invalid signature." };
};

const attributesOf = (value: unknown): Record<string, AttributeValue> => {
  const record = asRecord(value);
  if (!record) {
    return {};
  }
  const result: Record<string, AttributeValue> = {};
  for (const [key, item] of Object.entries(record)) {
    if (
      typeof item === "string" ||
      typeof item === "number" ||
      typeof item === "boolean"
    ) {
      result[key] = item;
    }
  }
  return result;
};

const normalizeOne = (value: unknown, now: number): NormalizedEvent => {
  const record = asRecord(value);
  const title = asString(record?.title)?.trim();
  if (!(record && title)) {
    throw new NormalizeError("Each event needs a `title`.");
  }
  const kind = asString(record.kind)?.trim() || "event";
  const severity = asString(record.severity)?.toLowerCase();
  return {
    kind,
    title,
    summary: asString(record.summary),
    severity: isSeverity(severity) ? severity : "medium",
    fingerprint:
      asString(record.fingerprint)?.trim() ||
      `h:${stableHash(`${kind.toLowerCase()}\n${title}`)}`,
    externalId: asString(record.externalId),
    url: asString(record.url),
    environment: asString(record.environment),
    subject: asString(record.subject),
    repo: asString(record.repo),
    occurredAt: asTimestamp(record.occurredAt) ?? now,
    attributes: attributesOf(record.attributes),
  };
};

const eventList = (payload: unknown): unknown[] => {
  if (Array.isArray(payload)) {
    return payload;
  }
  const events = asRecord(payload)?.events;
  return Array.isArray(events) ? events : [payload];
};

export const normalizeWebhook = (
  payload: unknown,
  _request: VendorRequest,
  now: number
): NormalizedEvent[] =>
  eventList(payload)
    .slice(0, MAX_EVENTS_PER_DELIVERY)
    .map((item) => normalizeOne(item, now));

export const webhookAdapter: VendorAdapter = {
  kind: "webhook",
  verify: verifyWebhookSignature,
  normalize: normalizeWebhook,
  deliveryId: (request) =>
    request.headers.get(IDEMPOTENCY_HEADER)?.trim().slice(0, DELIVERY_ID_MAX) ||
    null,
};
