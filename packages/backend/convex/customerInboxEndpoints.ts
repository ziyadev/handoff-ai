import { env } from "./_generated/server";
import type { InboxEndpoints } from "./customerInboxProviders/types";
import { DEFAULT_INBOX_ENDPOINTS } from "./customerInboxProviders/types";
import { OAUTH_CALLBACK_PATH } from "./httpPaths";

// Where the customer inbox providers' APIs are: the real ones, unless
// HANDOFF_INBOX_URLS names others ({"gmailApi": "http://127.0.0.1:…", …});
// tests and the e2e point them at local fake servers.

const HTTP_URL = /^https?:\/\//u;
const TRAILING_SLASHES = /\/+$/u;

/** The overrides as key → URL; anything malformed is ignored. */
export const parseInboxOverrides = (
  raw: string | undefined
): Partial<InboxEndpoints> => {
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
  const known = new Set(Object.keys(DEFAULT_INBOX_ENDPOINTS));
  return Object.fromEntries(
    Object.entries(parsed).filter(
      (entry): entry is [string, string] =>
        known.has(entry[0]) &&
        typeof entry[1] === "string" &&
        HTTP_URL.test(entry[1])
    )
  );
};

export const inboxEndpoints = (): InboxEndpoints => ({
  ...DEFAULT_INBOX_ENDPOINTS,
  ...parseInboxOverrides(env.HANDOFF_INBOX_URLS),
});

/**
 * The Gmail sign-in's redirect: the same loopback callback as integration
 * sign-ins (the desktop app's local backend answers on 127.0.0.1).
 */
export const inboxRedirectUri = (): string =>
  `${env.CONVEX_SITE_URL}${OAUTH_CALLBACK_PATH}`;

/** Base of the WhatsApp webhook URL people paste into Meta. */
export const inboxWebhookBase = (): string =>
  (env.SIGNALS_PUBLIC_URL || env.CONVEX_SITE_URL).replace(TRAILING_SLASHES, "");
