import { requirePublicHttps, vendorError } from "./normalize";
import { asRecord, asString } from "./shared";
import type {
  VendorSetupInput,
  VendorSetupResult,
  VendorTeardownInput,
} from "./types";

// PostHog auto-setup with the user's personal API key (scope
// `hog_function:write`): one hog function of type `internal_destination` from
// the `template-webhook` template, filtered on the error tracking lifecycle
// events. Our secret goes in `secret_headers` (encrypted by PostHog, hidden
// after saving, kept out of its logs). Hog functions can't be DELETEd
// (ForbidDestroyModel): teardown PATCHes `deleted: true`.
//
// PostHog's fetch blocks internal hosts (localhost, private IPs), so the URL
// must be public; we also require https.

export const DEFAULT_POSTHOG_HOST = "https://us.posthog.com";
const PROJECT_ID = /^\d+$/u;
// Ingestion hosts (us.i.posthog.com) don't serve the API.
const INGEST_HOST = /^(?<region>[a-z]+)\.i\.posthog\.com$/u;

/** `https://<host>` for the PostHog API (app host, not the ingestion host). */
export const posthogApiHost = (raw: string | undefined): string => {
  const value = raw?.trim() || DEFAULT_POSTHOG_HOST;
  const url = new URL(value.includes("://") ? value : `https://${value}`);
  if (url.protocol !== "https:") {
    throw new Error("The PostHog host must use https.");
  }
  const region = INGEST_HOST.exec(url.hostname)?.groups?.region;
  return region ? `https://${region}.posthog.com` : url.origin;
};

export const posthogProjectId = (raw: string | undefined): string => {
  const value = raw?.trim() ?? "";
  if (!PROJECT_ID.test(value)) {
    throw new Error("The PostHog project id is a number (Project settings).");
  }
  return value;
};

/** Hog function body for `template-webhook` (exported for tests). */
export const posthogFunctionBody = (url: string, secret: string) => ({
  type: "internal_destination",
  template_id: "template-webhook",
  name: "Handoff signals",
  description:
    "Sends error tracking issues (created, reopened, spiking) to Handoff.",
  enabled: true,
  filters: {
    source: "internal-events",
    events: [
      { id: "$error_tracking_issue_created", type: "events" },
      { id: "$error_tracking_issue_reopened", type: "events" },
      { id: "$error_tracking_issue_spiking", type: "events" },
    ],
  },
  inputs: {
    url: { value: url },
    method: { value: "POST" },
    body: {
      value: { event: "{event}", project: "{project}", source: "{source}" },
    },
    headers: { value: { "Content-Type": "application/json" } },
    secret_headers: { value: { Authorization: `Bearer ${secret}` } },
  },
});

const functionsUrl = (host: string, projectId: string) =>
  `${host}/api/projects/${projectId}/hog_functions/`;

const headers = (apiToken: string) => ({
  authorization: `Bearer ${apiToken}`,
  "content-type": "application/json",
});

export const posthogSetup = async (
  input: VendorSetupInput
): Promise<VendorSetupResult> => {
  requirePublicHttps("PostHog", input.url);
  const host = posthogApiHost(input.config.host);
  const projectId = posthogProjectId(input.config.projectId);
  const response = await fetch(functionsUrl(host, projectId), {
    method: "POST",
    headers: headers(input.apiToken),
    body: JSON.stringify(posthogFunctionBody(input.url, input.secret)),
  });
  if (!response.ok) {
    throw await vendorError("PostHog", "destination setup", response);
  }
  const id = asString(asRecord(await response.json())?.id);
  if (!id) {
    throw new Error("PostHog didn't return the destination id.");
  }
  return { externalId: id, config: { host, projectId } };
};

export const posthogTeardown = async (
  input: VendorTeardownInput
): Promise<void> => {
  const host = posthogApiHost(input.config.host);
  const projectId = posthogProjectId(input.config.projectId);
  const response = await fetch(
    `${functionsUrl(host, projectId)}${encodeURIComponent(input.externalId)}/`,
    {
      method: "PATCH",
      headers: headers(input.apiToken),
      body: JSON.stringify({ deleted: true }),
    }
  );
  if (!response.ok && response.status !== 404) {
    throw await vendorError("PostHog", "destination removal", response);
  }
};
