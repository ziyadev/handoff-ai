import type { NormalizedEvent, Severity } from "../signalModel";
import { linearSetup, linearTeardown } from "./linearSetup";
import { attributes, firstOf, parseJson } from "./normalize";
import {
  asNumber,
  asRecord,
  asString,
  asTimestamp,
  verifyBodyHmac,
} from "./shared";
import type { VendorAdapter, VendorRequest, VerifyResult } from "./types";
import { NormalizeError } from "./types";

// Linear webhooks (Issue resource). Auto-setup: GraphQL `webhookCreate` with
// our secret (`WebhookCreateInput.secret`, up to 256 chars; Linear needs a
// public https URL). `Linear-Signature` = hex HMAC-SHA256 of the raw body;
// the body's `webhookTimestamp` (ms, inside the signed body) must be within
// 60s. `Linear-Delivery` (UUID) is the delivery id.
// Issue `create` -> `issue`; `update` only when labels changed (so label
// rules can pick up issues labeled later). Grouped per issue.

export const LINEAR_TOLERANCE_MS = 60 * 1000;

const PRIORITY_SEVERITY: Record<number, Severity> = {
  0: "low",
  1: "critical",
  2: "high",
  3: "medium",
  4: "low",
};

export const verifyLinear = async (
  request: Pick<VendorRequest, "body" | "headers">,
  secret: string,
  now: number
): Promise<VerifyResult> => {
  const signed = await verifyBodyHmac(
    "SHA-256",
    secret,
    request.body,
    request.headers.get("linear-signature")
  );
  if (!signed.ok) {
    return signed;
  }
  const timestamp = asNumber(
    asRecord(parseJson(request.body))?.webhookTimestamp
  );
  if (timestamp === undefined) {
    return { ok: false, reason: "Missing webhookTimestamp." };
  }
  return Math.abs(now - timestamp) > LINEAR_TOLERANCE_MS
    ? { ok: false, reason: "Signature timestamp out of tolerance." }
    : { ok: true };
};

const names = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [])
    .map((item) => asString(asRecord(item)?.name))
    .filter((name): name is string => name !== undefined);

export const normalizeLinear = (
  payload: unknown,
  now: number
): NormalizedEvent[] => {
  const record = asRecord(payload);
  const data = asRecord(record?.data);
  if (!(record && data)) {
    throw new NormalizeError("Expected a Linear webhook body with `data`.");
  }
  const action = asString(record.action);
  const labelsChanged =
    action === "update" && asRecord(record.updatedFrom)?.labelIds !== undefined;
  if (
    asString(record.type) !== "Issue" ||
    !(action === "create" || labelsChanged)
  ) {
    return [];
  }
  const id = asString(data.id);
  const identifier = asString(data.identifier);
  const priority = asNumber(data.priority);
  const team = asRecord(data.team);
  const state = asRecord(data.state);
  return [
    {
      kind: "issue",
      title: firstOf(asString(data.title), identifier) ?? "Linear issue",
      summary: asString(data.description),
      severity:
        priority === undefined
          ? "medium"
          : (PRIORITY_SEVERITY[priority] ?? "medium"),
      fingerprint: `issue:${id ?? identifier ?? ""}`,
      externalId: id,
      url: firstOf(asString(data.url), asString(record.url)),
      subject: identifier,
      occurredAt:
        asTimestamp(record.createdAt) ?? asTimestamp(data.updatedAt) ?? now,
      attributes: attributes({
        action,
        team: firstOf(asString(team?.key), asString(team?.name)),
        labels: names(data.labels).join(","),
        priority: asString(data.priorityLabel),
        state: asString(state?.name),
        stateType: asString(state?.type),
        identifier,
        actor: asString(asRecord(record.actor)?.name),
      }),
    },
  ];
};

export const linearAdapter: VendorAdapter = {
  kind: "linear",
  verify: verifyLinear,
  normalize: (payload, _request, now) => normalizeLinear(payload, now),
  deliveryId: (request) =>
    request.headers.get("linear-delivery")?.trim() || null,
  setup: linearSetup,
  teardown: linearTeardown,
};
