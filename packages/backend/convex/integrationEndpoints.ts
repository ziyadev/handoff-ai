import { env } from "./_generated/server";
import type { IntegrationProvider } from "./integrationProviders";

// Where an integration's MCP server is: the vendor's own URL
// (integrationProviders.ts), unless HANDOFF_INTEGRATION_URLS names another
// for that id (test deployments point one at a fixture server).

const HTTP_URL = /^https?:\/\//u;

/** The overrides as id → URL; anything malformed is ignored. */
export const parseServerOverrides = (
  raw: string | undefined
): Record<string, string> => {
  if (!raw?.trim()) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(parsed).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === "string" && HTTP_URL.test(entry[1])
    )
  );
};

/** The MCP endpoint to call for a provider. */
export const serverUrlOf = (provider: IntegrationProvider): string =>
  parseServerOverrides(env.HANDOFF_INTEGRATION_URLS)[provider.id] ??
  provider.serverUrl;
