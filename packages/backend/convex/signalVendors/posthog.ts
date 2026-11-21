import type { NormalizedEvent, Severity } from "../signalModel";
import { attributes, firstOf } from "./normalize";
import { posthogSetup, posthogTeardown } from "./posthogSetup";
import {
  asNumber,
  asRecord,
  asString,
  asTimestamp,
  pick,
  verifyBearer,
} from "./shared";
import type { VendorAdapter } from "./types";
import { NormalizeError } from "./types";

// PostHog error tracking alerts. Auto-setup creates one hog function
// (`internal_destination`, template `template-webhook`) on the three issue
// lifecycle events; its body is `{ event, project, source }` (PostHog
// globals) and it sends `Authorization: Bearer <secret>` from the encrypted
// `secret_headers` input (PostHog doesn't sign by default). Manual setup:
// an HTTP webhook alert with the same body and header.
//
// Event properties (products/error_tracking, skill authoring-error-tracking-
// alerts): `name` (issue title), `description`, `status`, `fingerprint`,
// `exception_timestamp`, `$exception_issue_id` (created/reopened only, the
// exception's properties are spread on), `current_bucket_value` and
// `computed_baseline` (spiking). `event.distinct_id` is the issue id.

export const POSTHOG_EVENTS = {
  $error_tracking_issue_created: { status: "new", severity: "medium" },
  $error_tracking_issue_reopened: { status: "reopened", severity: "high" },
  $error_tracking_issue_spiking: { status: "spiking", severity: "high" },
} as const satisfies Record<string, { severity: Severity; status: string }>;

const isPosthogEvent = (name: string): name is keyof typeof POSTHOG_EVENTS =>
  Object.hasOwn(POSTHOG_EVENTS, name);

const TITLE_BY_STATUS: Record<string, string> = {
  new: "New issue",
  reopened: "Issue reopened",
  spiking: "Issue spiking",
};

export const normalizePosthog = (
  payload: unknown,
  now: number
): NormalizedEvent[] => {
  const event = asRecord(pick(payload, "event"));
  const name = asString(event?.event);
  if (!(event && name)) {
    throw new NormalizeError("Expected a PostHog `event` object.");
  }
  const properties = asRecord(event.properties) ?? {};
  const project = asRecord(pick(payload, "project"));
  const projectUrl = asString(project?.url);
  const issueId = firstOf(
    asString(properties.$exception_issue_id),
    asString(event.distinct_id)
  );
  const known = isPosthogEvent(name) ? POSTHOG_EVENTS[name] : null;
  const issueName = firstOf(asString(properties.name), name) ?? name;
  const description = asString(properties.description);
  const types = properties.$exception_types;
  const exceptionType = Array.isArray(types) ? asString(types[0]) : undefined;
  const fingerprintKey = firstOf(issueId, asString(properties.fingerprint));
  return [
    {
      kind: known ? "error" : "event",
      title: known
        ? `${TITLE_BY_STATUS[known.status]}: ${issueName}`
        : issueName,
      summary: description,
      severity: known?.severity ?? "medium",
      fingerprint: fingerprintKey
        ? `issue:${fingerprintKey}`
        : `event:${asString(event.uuid) ?? name}`,
      externalId: issueId,
      url:
        projectUrl && issueId
          ? `${projectUrl}/error-tracking/${encodeURIComponent(issueId)}`
          : asString(event.url),
      environment: firstOf(
        asString(properties.$environment),
        asString(properties.environment)
      ),
      subject: asString(project?.name),
      occurredAt:
        asTimestamp(properties.exception_timestamp) ??
        asTimestamp(event.timestamp) ??
        now,
      attributes: attributes({
        issueId,
        status: known?.status,
        event: name,
        exceptionType,
        count: asNumber(properties.current_bucket_value),
        baseline: asNumber(properties.computed_baseline),
        projectId: asString(project?.id),
      }),
    },
  ];
};

export const posthogAdapter: VendorAdapter = {
  kind: "posthog",
  verify: (request, secret) => verifyBearer(request.headers, secret),
  normalize: (payload, _request, now) => normalizePosthog(payload, now),
  // Retries resend the same event uuid.
  deliveryId: (_request, payload) =>
    asString(pick(payload, "event.uuid")) ?? null,
  setup: posthogSetup,
  teardown: posthogTeardown,
};
