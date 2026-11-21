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

// ---- Sign in with PostHog (OAuth) -------------------------------------------------
//
// The PostHog integration's OAuth token (oauth.posthog.com, the same grant the
// PostHog MCP server uses) is a regular PostHog API token: PostHog's MCP server
// calls the REST API with it. It is issued by the region-agnostic host, so the
// home region is found the way PostHog's MCP proxy does it: ask both clouds,
// only the home region knows the token (401 elsewhere, 403 when it knows the
// token but a scope is missing).

export const POSTHOG_CLOUD_HOSTS = [
  "https://us.posthog.com",
  "https://eu.posthog.com",
] as const;
const MAX_ORGANIZATIONS = 20;
const PAGE_LIMIT = 200;

export interface PosthogProject {
  id: string;
  name: string;
  organization: string;
}

interface Named {
  id: string;
  name: string;
}

const namedList = (body: unknown): Named[] => {
  const results = asRecord(body)?.results;
  if (!Array.isArray(results)) {
    return [];
  }
  return results.flatMap((item) => {
    const record = asRecord(item);
    const rawId = record?.id;
    const id =
      typeof rawId === "number" ? String(rawId) : asString(rawId)?.trim();
    if (!id) {
      return [];
    }
    return [{ id, name: asString(record?.name)?.trim() || id }];
  });
};

const getJson = (url: string, apiToken: string) =>
  fetch(url, { headers: { authorization: `Bearer ${apiToken}` } });

/** The token's home cloud and its organizations. */
const posthogHome = async (
  apiToken: string
): Promise<{ host: string; organizations: Named[] }> => {
  const responses = await Promise.all(
    POSTHOG_CLOUD_HOSTS.map(async (host) => ({
      host,
      response: await getJson(
        `${host}/api/organizations/?limit=${PAGE_LIMIT}`,
        apiToken
      ),
    }))
  );
  const home = responses.find(({ response }) => response.ok);
  if (home) {
    return {
      host: home.host,
      organizations: namedList(await home.response.json()),
    };
  }
  const known = responses.find(({ response }) => response.status === 403);
  const failed = known ?? responses[0];
  if (!failed) {
    throw new Error("PostHog didn't answer.");
  }
  throw await vendorError("PostHog", "organization lookup", failed.response);
};

/**
 * Projects the token can reach, across its organizations, with the API host
 * of the token's region (US or EU cloud).
 */
export const posthogProjects = async (
  apiToken: string
): Promise<{ host: string; projects: PosthogProject[] }> => {
  const { host, organizations } = await posthogHome(apiToken);
  const perOrganization = await Promise.all(
    organizations.slice(0, MAX_ORGANIZATIONS).map(async (organization) => {
      const response = await getJson(
        `${host}/api/organizations/${encodeURIComponent(organization.id)}/projects/?limit=${PAGE_LIMIT}`,
        apiToken
      );
      // A token limited to some projects can't list every organization.
      if (!response.ok) {
        return { error: response, projects: [] };
      }
      return {
        error: null,
        projects: namedList(await response.json()).map((project) => ({
          ...project,
          organization: organization.name,
        })),
      };
    })
  );
  const projects = perOrganization.flatMap((entry) => entry.projects);
  const firstError = perOrganization.find((entry) => entry.error)?.error;
  if (projects.length === 0 && firstError) {
    throw await vendorError("PostHog", "project lookup", firstError);
  }
  return { host, projects };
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
