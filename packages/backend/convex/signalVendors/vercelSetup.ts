import { requirePublicHttps, vendorError } from "./normalize";
import { asRecord, asString } from "./shared";
import type {
  VendorSetupInput,
  VendorSetupResult,
  VendorTeardownInput,
} from "./types";

// Vercel auto-setup with the user's access token: `POST /v1/webhooks`
// (events `deployment.error`, optional `projectIds`) on the team in
// `config.teamId` (id or slug; empty = the token's personal account). The
// response carries the signing `secret`, which replaces ours. Teardown:
// `DELETE /v1/webhooks/<id>`.

const API = "https://api.vercel.com";
const PROJECT_ID = /^[A-Za-z0-9_]+$/u;
const MAX_PROJECTS = 20;

const teamQuery = (teamId: string | undefined): string => {
  const value = teamId?.trim();
  if (!value) {
    return "";
  }
  const key = value.startsWith("team_") ? "teamId" : "slug";
  return `?${key}=${encodeURIComponent(value)}`;
};

/** `config.projectIds`: comma-separated Vercel project ids (optional). */
export const vercelProjectIds = (raw: string | undefined): string[] => {
  const ids = (raw ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "");
  for (const id of ids) {
    if (!PROJECT_ID.test(id)) {
      throw new Error(`"${id}" isn't a Vercel project id (prj_...).`);
    }
  }
  return ids.slice(0, MAX_PROJECTS);
};

const headers = (apiToken: string) => ({
  authorization: `Bearer ${apiToken}`,
  "content-type": "application/json",
});

export const vercelSetup = async (
  input: VendorSetupInput
): Promise<VendorSetupResult> => {
  requirePublicHttps("Vercel", input.url);
  const projectIds = vercelProjectIds(input.config.projectIds);
  const response = await fetch(
    `${API}/v1/webhooks${teamQuery(input.config.teamId)}`,
    {
      method: "POST",
      headers: headers(input.apiToken),
      body: JSON.stringify({
        url: input.url,
        events: ["deployment.error"],
        ...(projectIds.length > 0 ? { projectIds } : {}),
      }),
    }
  );
  if (!response.ok) {
    throw await vendorError("Vercel", "webhook setup", response);
  }
  const created = asRecord(await response.json());
  const id = asString(created?.id);
  const secret = asString(created?.secret);
  if (!(id && secret)) {
    throw new Error("Vercel didn't return the webhook id and secret.");
  }
  return { externalId: id, signingSecret: secret };
};

export const vercelTeardown = async (
  input: VendorTeardownInput
): Promise<void> => {
  const response = await fetch(
    `${API}/v1/webhooks/${encodeURIComponent(input.externalId)}${teamQuery(input.config.teamId)}`,
    { method: "DELETE", headers: headers(input.apiToken) }
  );
  if (!response.ok && response.status !== 404) {
    throw await vendorError("Vercel", "webhook removal", response);
  }
};
