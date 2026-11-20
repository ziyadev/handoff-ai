import {
  discoverAuthorizationServerMetadata,
  refreshAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";
import {
  InvalidClientError,
  InvalidGrantError,
  InvalidTokenError,
  UnauthorizedClientError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import {
  decryptSecret,
  encryptSecret,
  INTEGRATION_KEY_VERSION,
} from "./integrationCrypto";
import { resolveClientForTokens } from "./integrationOAuth";
import { getIntegrationProvider } from "./integrationProviders";
import schema from "./schema";

// Access tokens for a connection: decrypt, and refresh (refresh_token grant)
// when the token is about to expire. Rotated tokens are written through
// `saveRefreshedTokens`, which re-reads the row so concurrent refreshes never
// clobber each other.

/** Refresh when the token expires within this window. */
const REFRESH_MARGIN_MS = 60_000;

export const AUTH_EXPIRED = "auth-expired";

/** Typed error: the vendor no longer accepts this connection's grant. */
export const authExpiredError = (name: string) =>
  new ConvexError({
    code: AUTH_EXPIRED,
    message: `${name} authorization expired. Reconnect it to keep using it.`,
  });

export const isAuthExpiredError = (error: unknown): boolean =>
  error instanceof ConvexError &&
  typeof error.data === "object" &&
  error.data !== null &&
  (error.data as { code?: unknown }).code === AUTH_EXPIRED;

const isRejectedGrant = (error: unknown) =>
  error instanceof InvalidGrantError ||
  error instanceof InvalidClientError ||
  error instanceof UnauthorizedClientError ||
  error instanceof InvalidTokenError;

export const needsRefresh = (
  credential: Pick<Doc<"integrationCredentials">, "expiresAt">,
  now: number
) =>
  credential.expiresAt !== undefined &&
  credential.expiresAt - now < REFRESH_MARGIN_MS;

// ---- Internal functions ------------------------------------------------------------

export const credentialFor = internalQuery({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.union(
    v.null(),
    v.object({
      integrationId: v.string(),
      credential: schema.doc("integrationCredentials"),
    })
  ),
  handler: async (ctx, { connectionId }) => {
    const connection = await ctx.db.get("integrationConnections", connectionId);
    if (!connection) {
      return null;
    }
    const credential = await ctx.db
      .query("integrationCredentials")
      .withIndex("by_connectionId", (q) => q.eq("connectionId", connectionId))
      .first();
    return credential
      ? { integrationId: connection.integrationId, credential }
      : null;
  },
});

/**
 * Stores refreshed tokens unless another refresh got there first (the row no
 * longer holds the access token this refresh started from). Returns the
 * encrypted access token that is now current.
 */
export const saveRefreshedTokens = internalMutation({
  args: {
    credentialId: v.id("integrationCredentials"),
    previousAccessTokenEnc: v.string(),
    accessTokenEnc: v.string(),
    refreshTokenEnc: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, args) => {
    const current = await ctx.db.get(
      "integrationCredentials",
      args.credentialId
    );
    if (!current) {
      return null;
    }
    if (current.accessTokenEnc !== args.previousAccessTokenEnc) {
      return current.accessTokenEnc;
    }
    await ctx.db.patch("integrationCredentials", args.credentialId, {
      accessTokenEnc: args.accessTokenEnc,
      // Servers that don't rotate refresh tokens keep the old one valid.
      refreshTokenEnc: args.refreshTokenEnc ?? current.refreshTokenEnc,
      expiresAt: args.expiresAt,
      keyVersion: INTEGRATION_KEY_VERSION,
    });
    return args.accessTokenEnc;
  },
});

export const markAuthExpired = internalMutation({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const connection = await ctx.db.get("integrationConnections", connectionId);
    if (connection && connection.health !== "auth-expired") {
      await ctx.db.patch("integrationConnections", connectionId, {
        health: "auth-expired",
      });
    }
    return null;
  },
});

// ---- Access tokens -------------------------------------------------------------------

const refresh = async (
  ctx: ActionCtx,
  connectionId: Id<"integrationConnections">,
  integrationId: string,
  credential: Doc<"integrationCredentials">
): Promise<string> => {
  const provider = getIntegrationProvider(integrationId);
  if (!(provider && credential.refreshTokenEnc && credential.issuer)) {
    await ctx.runMutation(internal.integrationTokens.markAuthExpired, {
      connectionId,
    });
    throw authExpiredError(provider?.name ?? "This integration");
  }
  const clientInformation = await resolveClientForTokens(ctx, provider, {
    issuer: credential.issuer,
    clientId: credential.oauthClientId,
  });
  let tokens: Awaited<ReturnType<typeof refreshAuthorization>>;
  try {
    tokens = await refreshAuthorization(credential.issuer, {
      metadata: await discoverAuthorizationServerMetadata(credential.issuer),
      clientInformation,
      refreshToken: await decryptSecret(credential.refreshTokenEnc),
      resource: credential.resource,
    });
  } catch (error) {
    if (!isRejectedGrant(error)) {
      throw error;
    }
    // A concurrent refresh may have rotated the (single-use) refresh token;
    // its result is then the one to use.
    const latest = await ctx.runQuery(
      internal.integrationTokens.credentialFor,
      {
        connectionId,
      }
    );
    if (
      latest &&
      latest.credential.accessTokenEnc !== credential.accessTokenEnc &&
      !needsRefresh(latest.credential, Date.now())
    ) {
      return await decryptSecret(latest.credential.accessTokenEnc);
    }
    await ctx.runMutation(internal.integrationTokens.markAuthExpired, {
      connectionId,
    });
    throw authExpiredError(provider.name);
  }
  const accessTokenEnc = await encryptSecret(tokens.access_token);
  const current = await ctx.runMutation(
    internal.integrationTokens.saveRefreshedTokens,
    {
      credentialId: credential._id,
      previousAccessTokenEnc: credential.accessTokenEnc,
      accessTokenEnc,
      refreshTokenEnc: tokens.refresh_token
        ? await encryptSecret(tokens.refresh_token)
        : undefined,
      expiresAt:
        typeof tokens.expires_in === "number"
          ? Date.now() + tokens.expires_in * 1000
          : undefined,
    }
  );
  if (current === null) {
    throw new ConvexError("Integration not found.");
  }
  return current === accessTokenEnc
    ? tokens.access_token
    : await decryptSecret(current);
};

/** Whether a refresh token is stored (so a 401 can be retried once). */
export const canRefresh = async (
  ctx: ActionCtx,
  connectionId: Id<"integrationConnections">
) => {
  const found = await ctx.runQuery(internal.integrationTokens.credentialFor, {
    connectionId,
  });
  return found?.credential.refreshTokenEnc !== undefined;
};

/**
 * A usable access token for a connection, refreshed when it is about to
 * expire. Throws `authExpiredError` (and marks the connection) when the
 * vendor rejects the grant.
 */
export const accessTokenFor = async (
  ctx: ActionCtx,
  connectionId: Id<"integrationConnections">,
  options: { forceRefresh?: boolean } = {}
): Promise<string> => {
  const found = await ctx.runQuery(internal.integrationTokens.credentialFor, {
    connectionId,
  });
  if (!found) {
    throw new ConvexError("Integration not found.");
  }
  const { credential, integrationId } = found;
  const refreshNow =
    needsRefresh(credential, Date.now()) ||
    (options.forceRefresh === true && credential.refreshTokenEnc !== undefined);
  if (!refreshNow) {
    return await decryptSecret(credential.accessTokenEnc);
  }
  return await refresh(ctx, connectionId, integrationId, credential);
};

/** For server-side callers (agent runs): the connection's bearer token. */
export const getAccessToken = internalAction({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.string(),
  handler: async (ctx, { connectionId }) =>
    await accessTokenFor(ctx, connectionId),
});
