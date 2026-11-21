import { requirePublicHttps, vendorError } from "./normalize";
import { asRecord, asString, pick } from "./shared";
import type {
  VendorSetupInput,
  VendorSetupResult,
  VendorTeardownInput,
} from "./types";

// Linear auto-setup with a personal API key (sent as `Authorization: <key>`,
// no Bearer; the key's user needs workspace API management permission).
// `webhookCreate` takes our signing secret (`WebhookCreateInput.secret`) and
// a public https URL; `config.teamId` (key like `ENG` or team UUID) scopes it,
// empty = all public teams. Teardown: `webhookDelete`.

const API = "https://api.linear.app/graphql";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const CREATE = `mutation HandoffWebhookCreate($input: WebhookCreateInput!) {
  webhookCreate(input: $input) { success webhook { id enabled } }
}`;
const DELETE = `mutation HandoffWebhookDelete($id: String!) {
  webhookDelete(id: $id) { success }
}`;
const TEAM_BY_KEY = `query HandoffTeamByKey($key: String!) {
  teams(filter: { key: { eqIgnoreCase: $key } }, first: 1) { nodes { id key } }
}`;

const graphql = async (
  apiToken: string,
  action: string,
  query: string,
  variables: Record<string, unknown>
): Promise<unknown> => {
  const response = await fetch(API, {
    method: "POST",
    headers: { authorization: apiToken, "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    throw await vendorError("Linear", action, response);
  }
  const result = asRecord(await response.json());
  const errors = Array.isArray(result?.errors) ? result.errors : [];
  if (errors.length > 0) {
    const message =
      asString(asRecord(errors[0])?.message) ?? "unknown GraphQL error";
    throw new Error(`Linear ${action} failed: ${message}`);
  }
  return result?.data;
};

const resolveTeamId = async (
  apiToken: string,
  team: string | undefined
): Promise<string | null> => {
  const value = team?.trim();
  if (!value) {
    return null;
  }
  if (UUID.test(value)) {
    return value;
  }
  const data = await graphql(apiToken, "team lookup", TEAM_BY_KEY, {
    key: value,
  });
  const nodes = pick(data, "teams.nodes");
  const id = Array.isArray(nodes)
    ? asString(asRecord(nodes[0])?.id)
    : undefined;
  if (!id) {
    throw new Error(`No Linear team with key "${value}".`);
  }
  return id;
};

export const linearSetup = async (
  input: VendorSetupInput
): Promise<VendorSetupResult> => {
  requirePublicHttps("Linear", input.url);
  const teamId = await resolveTeamId(input.apiToken, input.config.teamId);
  const data = await graphql(input.apiToken, "webhook setup", CREATE, {
    input: {
      url: input.url,
      secret: input.secret,
      label: "Handoff signals",
      resourceTypes: ["Issue"],
      ...(teamId ? { teamId } : { allPublicTeams: true }),
    },
  });
  const id = asString(pick(data, "webhookCreate.webhook.id"));
  if (pick(data, "webhookCreate.success") !== true || !id) {
    throw new Error("Linear didn't create the webhook.");
  }
  return { externalId: id, config: teamId ? { teamId } : {} };
};

export const linearTeardown = async (
  input: VendorTeardownInput
): Promise<void> => {
  try {
    await graphql(input.apiToken, "webhook removal", DELETE, {
      id: input.externalId,
    });
  } catch (error) {
    // Already gone is fine.
    if (error instanceof Error && error.message.includes("not found")) {
      return;
    }
    throw error;
  }
};
