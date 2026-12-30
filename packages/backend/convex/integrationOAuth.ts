import {
  discoverAuthorizationServerMetadata,
  discoverOAuthServerInfo,
  exchangeAuthorization,
  registerClient,
  startAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  AuthorizationServerMetadata,
  OAuthClientInformationMixed,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { env } from "./_generated/server";
import { OAUTH_CALLBACK_PATH } from "./httpPaths";
import {
  decryptSecret,
  encryptSecret,
  INTEGRATION_KEY_VERSION,
  randomToken,
} from "./integrationCrypto";
import { serverUrlOf } from "./integrationEndpoints";
import type { IntegrationProvider } from "./integrationProviders";
import { getIntegrationProvider } from "./integrationProviders";

// OAuth 2.1 + PKCE for remote MCP servers, using the MCP SDK's stateless auth
// helpers (discovery, DCR, authorization URL, code exchange). State lives in
// integrationAuthRequests; tokens are encrypted before they are stored.

/** How long the user has to finish signing in. */
export const AUTH_REQUEST_TTL_MS = 10 * 60_000;
const CLIENT_NAME = "Handoff";

export const redirectUri = (): string =>
  `${env.CONVEX_SITE_URL}${OAUTH_CALLBACK_PATH}`;

const staticClient = (
  provider: IntegrationProvider
): OAuthClientInformationMixed | null => {
  if (provider.client.kind !== "static") {
    return null;
  }
  const clientId = env[provider.client.clientIdEnv];
  const clientSecret = env[provider.client.clientSecretEnv];
  if (!(clientId && clientSecret)) {
    throw new Error(
      `${provider.name} isn't configured on this deployment yet (set ${provider.client.clientIdEnv} and ${provider.client.clientSecretEnv}).`
    );
  }
  return { client_id: clientId, client_secret: clientSecret };
};

const clientFromCache = async (
  row: Doc<"integrationOAuthClients">
): Promise<OAuthClientInformationMixed> => ({
  client_id: row.clientId,
  ...(row.clientSecretEnc
    ? { client_secret: await decryptSecret(row.clientSecretEnc) }
    : {}),
  ...(row.tokenEndpointAuthMethod
    ? { token_endpoint_auth_method: row.tokenEndpointAuthMethod }
    : {}),
});

const isUsable = (row: Doc<"integrationOAuthClients">, now: number) =>
  !row.clientSecretExpiresAt || row.clientSecretExpiresAt > now;

/** A DCR client for this authorization server, registered once and cached. */
const dynamicClient = async (
  ctx: ActionCtx,
  issuer: string,
  metadata: AuthorizationServerMetadata | undefined
): Promise<OAuthClientInformationMixed> => {
  const callback = redirectUri();
  const cached = await ctx.runQuery(internal.integrations.getOAuthClient, {
    issuer,
    redirectUri: callback,
  });
  if (cached && isUsable(cached, Date.now())) {
    return await clientFromCache(cached);
  }
  const registered = await registerClient(issuer, {
    metadata,
    clientMetadata: {
      client_name: CLIENT_NAME,
      client_uri: env.SITE_URL,
      redirect_uris: [callback],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
  });
  const secretExpiresAt = registered.client_secret_expires_at;
  await ctx.runMutation(internal.integrations.saveOAuthClient, {
    issuer,
    redirectUri: callback,
    clientId: registered.client_id,
    clientSecretEnc: registered.client_secret
      ? await encryptSecret(registered.client_secret)
      : undefined,
    // RFC 7591: seconds since epoch, 0 = never expires.
    clientSecretExpiresAt: secretExpiresAt ? secretExpiresAt * 1000 : undefined,
    tokenEndpointAuthMethod: registered.token_endpoint_auth_method,
  });
  return registered;
};

const resolveClient = async (
  ctx: ActionCtx,
  provider: IntegrationProvider,
  issuer: string,
  metadata: AuthorizationServerMetadata | undefined
) => staticClient(provider) ?? (await dynamicClient(ctx, issuer, metadata));

/** Discovery → client → PKCE. Returns what the auth request row needs. */
export const beginAuthorization = async (
  ctx: ActionCtx,
  provider: IntegrationProvider
) => {
  const info = await discoverOAuthServerInfo(serverUrlOf(provider));
  const issuer = info.authorizationServerUrl;
  const metadata = info.authorizationServerMetadata;
  const clientInformation = await resolveClient(
    ctx,
    provider,
    issuer,
    metadata
  );
  // RFC 8707: send the protected resource metadata's `resource` verbatim.
  const resource = info.resourceMetadata?.resource;
  const scope =
    provider.scope ?? info.resourceMetadata?.scopes_supported?.join(" ");
  const state = randomToken();
  const callback = redirectUri();
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    metadata,
    clientInformation,
    redirectUrl: callback,
    scope: scope || undefined,
    state,
    resource,
  });
  return {
    url: authorizationUrl.toString(),
    state,
    codeVerifierEnc: await encryptSecret(codeVerifier),
    issuer,
    resource,
    clientId: clientInformation.client_id,
    redirectUri: callback,
  };
};

// ---- Callback ------------------------------------------------------------------

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const HTML_SPECIAL = /[&<>"']/gu;
const escapeHtml = (value: string) =>
  value.replace(HTML_SPECIAL, (char) => HTML_ESCAPES[char] ?? char);

/** Tiny page shown in the popup; it closes itself when it can. */
const page = (title: string, message: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:14px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#fbfaf8;color:#1c1b19}@media (prefers-color-scheme:dark){body{background:#1a1a19;color:#eceae5}}main{max-width:340px;padding:24px;text-align:center}h1{font-size:16px;margin:0 0 6px}p{margin:0;opacity:.7}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)} You can close this window.</p></main><script>setTimeout(function(){window.close()},600)</script></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    }
  );

const denialMessage = (error: string, description: string | null) =>
  error === "access_denied"
    ? "Access was declined, so nothing was connected."
    : (description ?? `Sign-in failed (${error}).`);

const errorMessage = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : "Couldn't finish signing in.";

/**
 * The client a grant was issued to, for token requests (code exchange,
 * refresh): our static app, or the cached DCR registration (with its secret).
 */
export const resolveClientForTokens = async (
  ctx: ActionCtx,
  provider: IntegrationProvider,
  grant: { clientId?: string; issuer: string; redirectUri?: string }
): Promise<OAuthClientInformationMixed> => {
  const fixed = staticClient(provider);
  if (fixed) {
    return fixed;
  }
  const cached = await ctx.runQuery(internal.integrations.getOAuthClient, {
    issuer: grant.issuer,
    redirectUri: grant.redirectUri ?? redirectUri(),
  });
  if (cached && (!grant.clientId || cached.clientId === grant.clientId)) {
    return await clientFromCache(cached);
  }
  if (!grant.clientId) {
    throw new Error("No OAuth client is registered for this connection.");
  }
  return { client_id: grant.clientId };
};

const exchange = async (
  ctx: ActionCtx,
  request: Doc<"integrationAuthRequests">,
  code: string
) => {
  const provider = getIntegrationProvider(request.integrationId);
  if (!provider) {
    throw new Error("Unknown integration.");
  }
  const metadata = await discoverAuthorizationServerMetadata(request.issuer);
  const clientInformation = await resolveClientForTokens(ctx, provider, {
    issuer: request.issuer,
    clientId: request.clientId,
    redirectUri: request.redirectUri,
  });
  const tokens = await exchangeAuthorization(request.issuer, {
    metadata,
    clientInformation,
    authorizationCode: code,
    codeVerifier: await decryptSecret(request.codeVerifierEnc),
    redirectUri: request.redirectUri,
    resource: request.resource,
  });
  return {
    accessTokenEnc: await encryptSecret(tokens.access_token),
    refreshTokenEnc: tokens.refresh_token
      ? await encryptSecret(tokens.refresh_token)
      : undefined,
    expiresAt:
      typeof tokens.expires_in === "number"
        ? Date.now() + tokens.expires_in * 1000
        : undefined,
    resource: request.resource ?? serverUrlOf(provider),
    issuer: request.issuer,
    oauthClientId: request.clientId,
    keyVersion: INTEGRATION_KEY_VERSION,
  };
};

/** GET /integrations/oauth/callback?code&state (or ?error&state). */
export const handleOAuthCallback = async (
  ctx: ActionCtx,
  req: Request
): Promise<Response> => {
  const params = new URL(req.url).searchParams;
  const state = params.get("state");
  const request = state
    ? await ctx.runQuery(internal.integrations.getAuthRequestByState, {
        state,
      })
    : null;
  if (!request) {
    return page(
      "Link expired",
      "This sign-in link is no longer valid. Start again from Handoff.",
      400
    );
  }
  if (request.status !== "pending") {
    return request.status === "done"
      ? page("Connected", "This integration is already connected.")
      : page("Sign-in failed", request.error ?? "Couldn't finish signing in.");
  }
  const requestId: Id<"integrationAuthRequests"> = request._id;
  const fail = async (
    message: string,
    reason: "denied" | "expired" | "failed",
    status = 400
  ) => {
    await ctx.runMutation(internal.integrations.failAuthRequest, {
      requestId,
      error: message,
      reason,
    });
    return page("Sign-in failed", message, status);
  };
  if (request.expiresAt < Date.now()) {
    return await fail(
      "Sign-in took too long. Start again from Handoff.",
      "expired"
    );
  }
  const vendorError = params.get("error");
  if (vendorError) {
    return await fail(
      denialMessage(vendorError, params.get("error_description")),
      vendorError === "access_denied" ? "denied" : "failed"
    );
  }
  const code = params.get("code");
  if (!code) {
    return await fail(
      "The sign-in response had no authorization code.",
      "failed"
    );
  }
  if (request.customerConnectionId) {
    // A customer inbox sign-in (Gmail with the person's own OAuth client).
    try {
      const { finishGmailSignIn } = await import("./customerInboxSync");
      await finishGmailSignIn(ctx, request, code);
      await ctx.runMutation(internal.integrations.finishCustomerAuthRequest, {
        requestId,
      });
    } catch (error) {
      return await fail(errorMessage(error), "failed", 502);
    }
    return page("Connected", "Your Gmail is connected to Handoff.");
  }
  try {
    const credentials = await exchange(ctx, request, code);
    await ctx.runMutation(internal.integrations.completeAuthorization, {
      requestId,
      ...credentials,
    });
  } catch (error) {
    return await fail(errorMessage(error), "failed", 502);
  }
  return page("Connected", "Your account is connected to Handoff.");
};
