import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { action, internalAction } from "./_generated/server";
import {
  inboxEndpoints,
  inboxRedirectUri,
  inboxWebhookBase,
} from "./customerInboxEndpoints";
import type { InboxProvider } from "./customerInboxModel";
import {
  FIRST_SYNC_LOOKBACK_MS,
  MESSAGE_TEXT_MAX,
  SYNC_CONVERSATIONS_MAX,
  SYNC_MESSAGES_MAX,
} from "./customerInboxModel";
import type { GoogleTokens } from "./customerInboxProviders/gmail";
import {
  exchangeGoogleCode,
  gmailConnector,
  googleAuthUrl,
  pkceChallenge,
  refreshGoogleToken,
} from "./customerInboxProviders/gmail";
import { instagramConnector } from "./customerInboxProviders/instagram";
import type {
  ConnectedAccount,
  InboxConnector,
  ProviderMessage,
  ReplyTarget,
} from "./customerInboxProviders/types";
import { ProviderError } from "./customerInboxProviders/types";
import { whatsappConnector } from "./customerInboxProviders/whatsapp";
import {
  decryptSecret,
  encryptSecret,
  INTEGRATION_KEY_VERSION,
  randomToken,
} from "./integrationCrypto";

// The customer inbox's network side (docs/inbox-connectors.md): connecting
// accounts, polling them, and delivering approved replies. Credentials are
// decrypted here, in actions, and go only to the provider's API: never
// into a query result, a log line or a prompt.

// ---- Credentials -------------------------------------------------------------------

/** What each provider's encrypted blob holds (customerSecrets.secretsEnc). */
export type InboxSecrets =
  | {
      accessToken?: string;
      clientId: string;
      clientSecret: string;
      expiresAt?: number;
      provider: "gmail";
      refreshToken?: string;
    }
  | {
      accessToken: string;
      appSecret: string;
      phoneNumberId: string;
      provider: "whatsapp";
      verifyToken: string;
    }
  | { accessToken: string; provider: "instagram"; refreshedAt: number };

const sealSecrets = async (secrets: InboxSecrets): Promise<string> =>
  await encryptSecret(JSON.stringify(secrets));

export const openSecrets = async (sealed: string): Promise<InboxSecrets> => {
  const parsed: unknown = JSON.parse(await decryptSecret(sealed));
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("provider" in parsed)
  ) {
    throw new Error("The stored credentials can't be read.");
  }
  return parsed as InboxSecrets;
};

/** Refresh a Google access token this long before it runs out. */
const TOKEN_REFRESH_MARGIN_MS = 2 * 60_000;
/** Refresh an Instagram token after this long (they last 60 days). */
const INSTAGRAM_REFRESH_AFTER_MS = 30 * 24 * 60 * 60_000;
/** A poll looks this far behind the last one, so nothing slips between. */
const SYNC_OVERLAP_MS = 5 * 60_000;
/** Conversations per ingest call (keeps each mutation's arguments small). */
const INGEST_CHUNK = 5;

const saveSecrets = async (
  ctx: ActionCtx,
  connectionId: Id<"customerConnections">,
  secrets: InboxSecrets
) => {
  await ctx.runMutation(internal.customerInbox.saveSecrets, {
    connectionId,
    secretsEnc: await sealSecrets(secrets),
    keyVersion: INTEGRATION_KEY_VERSION,
  });
};

const withGoogleTokens = (
  secrets: Extract<InboxSecrets, { provider: "gmail" }>,
  tokens: GoogleTokens
): InboxSecrets => ({
  ...secrets,
  accessToken: tokens.accessToken,
  expiresAt: tokens.expiresAt,
  refreshToken: tokens.refreshToken ?? secrets.refreshToken,
});

/**
 * The provider's connector and credentials ready to use: a Gmail access
 * token refreshed when it is about to run out, an Instagram token renewed
 * once a month.
 */
const readyConnector = async (
  ctx: ActionCtx,
  connectionId: Id<"customerConnections">,
  secrets: InboxSecrets
): Promise<{
  // The credentials match the connector by construction (one provider each).
  connector: InboxConnector<never>;
  credentials: never;
}> => {
  const endpoints = inboxEndpoints();
  if (secrets.provider === "gmail") {
    let current = secrets;
    const expired =
      !current.accessToken ||
      (current.expiresAt ?? 0) < Date.now() + TOKEN_REFRESH_MARGIN_MS;
    if (expired) {
      if (!current.refreshToken) {
        throw new ProviderError("Sign in to Gmail again.", {
          status: 401,
          auth: true,
        });
      }
      const tokens = await refreshGoogleToken({
        tokenUrl: endpoints.googleToken,
        clientId: current.clientId,
        clientSecret: current.clientSecret,
        refreshToken: current.refreshToken,
      });
      const next = withGoogleTokens(current, tokens);
      await saveSecrets(ctx, connectionId, next);
      current = next as typeof current;
    }
    return {
      connector: gmailConnector(endpoints.gmailApi) as InboxConnector<never>,
      credentials: { accessToken: current.accessToken ?? "" } as never,
    };
  }
  if (secrets.provider === "whatsapp") {
    return {
      connector: whatsappConnector(
        endpoints.whatsappApi
      ) as InboxConnector<never>,
      credentials: {
        accessToken: secrets.accessToken,
        phoneNumberId: secrets.phoneNumberId,
      } as never,
    };
  }
  const instagram = instagramConnector(endpoints.instagramApi);
  let token = secrets.accessToken;
  if (Date.now() - secrets.refreshedAt > INSTAGRAM_REFRESH_AFTER_MS) {
    const renewed = await instagram.refresh({ accessToken: token });
    token = renewed.accessToken;
    await saveSecrets(ctx, connectionId, {
      ...secrets,
      accessToken: token,
      refreshedAt: Date.now(),
    });
  }
  return {
    connector: instagram as InboxConnector<never>,
    credentials: { accessToken: token } as never,
  };
};

const failureText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isAuthFailure = (error: unknown): boolean =>
  error instanceof ProviderError && error.auth;

// ---- Polling ------------------------------------------------------------------------------

const clipMessage = (message: ProviderMessage): ProviderMessage => ({
  ...message,
  text: message.text.slice(0, MESSAGE_TEXT_MAX),
});

/**
 * One poll: the conversations changed since the last one (at most
 * SYNC_CONVERSATIONS_MAX), each read in full only when its version moved,
 * then stored and handed to agents. Its outcome schedules the next poll
 * (customerInbox.recordSync backs off on failures and stops on refused
 * credentials).
 */
export const sync = internalAction({
  args: { connectionId: v.id("customerConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const connection = await ctx.runQuery(
      internal.customerInbox.connectionForSync,
      { connectionId }
    );
    const pollable =
      connection?.secretsEnc &&
      (connection.status === "active" || connection.status === "error");
    if (!(connection && pollable && connection.secretsEnc)) {
      return null;
    }
    const startedAt = Date.now();
    try {
      const secrets = await openSecrets(connection.secretsEnc);
      const { connector, credentials } = await readyConnector(
        ctx,
        connectionId,
        secrets
      );
      if (!(connector.listConversations && connector.readThread)) {
        return null;
      }
      const since =
        connection.syncedUntil === null
          ? startedAt - FIRST_SYNC_LOOKBACK_MS
          : connection.syncedUntil - SYNC_OVERLAP_MS;
      const refs = await connector.listConversations(credentials, {
        since,
        limit: SYNC_CONVERSATIONS_MAX,
      });
      const versions: (string | null)[] = await ctx.runQuery(
        internal.customerInbox.knownVersions,
        { connectionId, externalIds: refs.map((ref) => ref.externalId) }
      );
      const changed = refs.filter(
        (ref, index) => versions[index] !== ref.version
      );
      const self: ConnectedAccount = connection.account;
      const read = await Promise.all(
        changed.map(async (ref) => {
          const thread = await connector.readThread?.(
            credentials,
            ref.externalId,
            { limit: SYNC_MESSAGES_MAX, self }
          );
          return {
            externalId: ref.externalId,
            version: ref.version,
            ...(thread?.contact ? { contact: thread.contact } : {}),
            ...(thread?.subject ? { subject: thread.subject } : {}),
            messages: (thread?.messages ?? []).map(clipMessage),
          };
        })
      );
      for (let start = 0; start < read.length; start += INGEST_CHUNK) {
        // biome-ignore lint/performance/noAwaitInLoops: in order, a few chunks.
        await ctx.runMutation(internal.customerInbox.ingest, {
          connectionId,
          conversations: read.slice(start, start + INGEST_CHUNK),
        });
      }
      await ctx.runMutation(internal.customerInbox.recordSync, {
        connectionId,
        ok: true,
        syncedUntil: startedAt,
      });
    } catch (error) {
      await ctx.runMutation(internal.customerInbox.recordSync, {
        connectionId,
        ok: false,
        error: failureText(error),
        authFailed: isAuthFailure(error),
      });
    }
    return null;
  },
});

// ---- Sending -----------------------------------------------------------------------------

export type DeliverResult =
  | { ok: true; externalId: string }
  | { ok: false; message: string };

/**
 * Sends one draft, only through the gate: claimSend checks the person's
 * yes for this exact draft and uses it up before anything leaves. Shared
 * by the scheduled send after a yes and the agent's send tool.
 */
export const deliverDraft = async (
  ctx: ActionCtx,
  draftId: Id<"customerDrafts">,
  approverName?: string
): Promise<DeliverResult> => {
  const claim = await ctx.runMutation(internal.customerReplies.claimSend, {
    draftId,
  });
  if (!claim.ok) {
    return { ok: false, message: claim.message };
  }
  const { send } = claim;
  const finish = async (outcome: { error?: string; externalId?: string }) =>
    await ctx.runMutation(internal.customerReplies.finishSend, {
      draftId,
      ...outcome,
      ...(approverName === undefined ? {} : { approverName }),
    });
  try {
    const connection = await ctx.runQuery(
      internal.customerInbox.connectionForSync,
      { connectionId: send.connectionId }
    );
    if (!connection?.secretsEnc) {
      throw new Error("That account was disconnected.");
    }
    const { connector, credentials } = await readyConnector(
      ctx,
      send.connectionId,
      await openSecrets(connection.secretsEnc)
    );
    const target: ReplyTarget = send.target;
    const sent = await connector.send(credentials, target, send.text);
    await finish({ externalId: sent.externalId });
    return { ok: true, externalId: sent.externalId };
  } catch (error) {
    const message = failureText(error);
    await finish({ error: message });
    if (isAuthFailure(error)) {
      await ctx.runMutation(internal.customerInbox.recordSync, {
        connectionId: send.connectionId,
        ok: false,
        error: message,
        authFailed: true,
      });
    }
    return { ok: false, message };
  }
};

/** Scheduled by a person's yes (customerReplies.settleCustomerReply). */
export const deliverApproved = internalAction({
  args: { draftId: v.id("customerDrafts"), approverName: v.string() },
  returns: v.null(),
  handler: async (ctx, { draftId, approverName }) => {
    await deliverDraft(ctx, draftId, approverName);
    return null;
  },
});

// ---- Connecting ---------------------------------------------------------------------------

const requireManager = async (ctx: ActionCtx) => {
  const viewer = await ctx.runQuery(internal.customerInbox.viewer, {});
  if (!viewer) {
    throw new ConvexError("No active workspace.");
  }
  if (!viewer.canManage) {
    throw new ConvexError(
      "Only people who can manage connections can connect an account."
    );
  }
  return viewer;
};

const connectFailed = (label: string, error: unknown) => {
  const failure = new ConvexError(
    `Couldn't connect ${label}: ${failureText(error)}`
  );
  failure.cause = error;
  return failure;
};

const requireText = (value: string, what: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new ConvexError(`Paste the ${what}.`);
  }
  return trimmed;
};

/** Where Meta sends this connection's messages, and the token it echoes. */
const webhookUrlOf = (publicId: string): string =>
  `${inboxWebhookBase()}/customer-inbox/whatsapp/${publicId}`;

const saveActive = async (
  ctx: ActionCtx,
  input: {
    account: ConnectedAccount;
    organizationId: string;
    provider: InboxProvider;
    publicId: string;
    secrets: InboxSecrets;
    userId: string;
  }
): Promise<Id<"customerConnections">> =>
  await ctx.runMutation(internal.customerInbox.saveConnection, {
    organizationId: input.organizationId,
    userId: input.userId,
    provider: input.provider,
    account: input.account,
    status: "active",
    publicId: input.publicId,
    secretsEnc: await sealSecrets(input.secrets),
    keyVersion: INTEGRATION_KEY_VERSION,
  });

/** WhatsApp Business: the phone number ID, a token and the app secret. */
export const connectWhatsapp = action({
  args: {
    phoneNumberId: v.string(),
    accessToken: v.string(),
    appSecret: v.string(),
  },
  returns: v.object({
    connectionId: v.id("customerConnections"),
    webhookUrl: v.string(),
    verifyToken: v.string(),
  }),
  handler: async (ctx, args) => {
    const viewer = await requireManager(ctx);
    const phoneNumberId = requireText(args.phoneNumberId, "phone number ID");
    const accessToken = requireText(args.accessToken, "access token");
    const appSecret = requireText(args.appSecret, "app secret");
    let account: ConnectedAccount;
    try {
      account = await whatsappConnector(inboxEndpoints().whatsappApi).verify({
        accessToken,
        phoneNumberId,
      });
    } catch (error) {
      throw connectFailed("WhatsApp", error);
    }
    const verifyToken = randomToken(24);
    const publicId = randomToken(16);
    const connectionId = await saveActive(ctx, {
      ...viewer,
      provider: "whatsapp",
      account,
      publicId,
      secrets: {
        provider: "whatsapp",
        accessToken,
        appSecret,
        phoneNumberId,
        verifyToken,
      },
    });
    const setup = await webhookFor(ctx, connectionId);
    return { connectionId, ...setup };
  },
});

/** Instagram: a token generated for the professional account. */
export const connectInstagram = action({
  args: { accessToken: v.string() },
  returns: v.object({ connectionId: v.id("customerConnections") }),
  handler: async (ctx, args) => {
    const viewer = await requireManager(ctx);
    const accessToken = requireText(args.accessToken, "access token");
    let account: ConnectedAccount;
    try {
      account = await instagramConnector(inboxEndpoints().instagramApi).verify({
        accessToken,
      });
    } catch (error) {
      throw connectFailed("Instagram", error);
    }
    const connectionId = await saveActive(ctx, {
      ...viewer,
      provider: "instagram",
      account,
      publicId: randomToken(16),
      secrets: { provider: "instagram", accessToken, refreshedAt: Date.now() },
    });
    return { connectionId };
  },
});

/**
 * Gmail: starts the sign-in with the person's own Google OAuth client
 * (Desktop app type). Open `url` in a popup and watch
 * `integrations.authRequest(requestId)`; Google redirects to the local
 * callback, which finishes it (finishGmailSignIn).
 */
export const startGmail = action({
  args: { clientId: v.string(), clientSecret: v.string() },
  returns: v.object({
    requestId: v.id("integrationAuthRequests"),
    connectionId: v.id("customerConnections"),
    url: v.string(),
  }),
  handler: async (ctx, args) => {
    const viewer = await requireManager(ctx);
    const clientId = requireText(args.clientId, "client ID");
    const clientSecret = requireText(args.clientSecret, "client secret");
    const endpoints = inboxEndpoints();
    const verifier = randomToken(48);
    const state = randomToken();
    const redirectUri = inboxRedirectUri();
    const connectionId: Id<"customerConnections"> = await ctx.runMutation(
      internal.customerInbox.saveConnection,
      {
        organizationId: viewer.organizationId,
        userId: viewer.userId,
        provider: "gmail",
        account: { name: "Gmail", address: "" },
        status: "connecting",
        publicId: randomToken(16),
        secretsEnc: await sealSecrets({
          provider: "gmail",
          clientId,
          clientSecret,
        }),
        keyVersion: INTEGRATION_KEY_VERSION,
      }
    );
    const requestId: Id<"integrationAuthRequests"> = await ctx.runMutation(
      internal.integrations.createAuthRequest,
      {
        state,
        codeVerifierEnc: await encryptSecret(verifier),
        organizationId: viewer.organizationId,
        userId: viewer.userId,
        integrationId: "gmail",
        scope: "workspace",
        disabledTools: [],
        accountName: "Gmail",
        issuer: endpoints.googleAuth,
        clientId,
        redirectUri,
        customerConnectionId: connectionId,
      }
    );
    const url = googleAuthUrl({
      authBase: endpoints.googleAuth,
      clientId,
      redirectUri,
      state,
      codeChallenge: await pkceChallenge(verifier),
    });
    return { requestId, connectionId, url };
  },
});

/** The loopback callback's Gmail half (integrationOAuth.handleOAuthCallback). */
export const finishGmailSignIn = async (
  ctx: ActionCtx,
  request: Doc<"integrationAuthRequests">,
  code: string
): Promise<void> => {
  const connectionId = request.customerConnectionId;
  if (!connectionId) {
    throw new Error("This sign-in isn't for a customer inbox.");
  }
  const connection = await ctx.runQuery(
    internal.customerInbox.connectionForSync,
    { connectionId }
  );
  if (!connection?.secretsEnc) {
    throw new Error("This sign-in was cancelled. Start again from Handoff.");
  }
  const secrets = await openSecrets(connection.secretsEnc);
  if (secrets.provider !== "gmail") {
    throw new Error("This sign-in isn't for Gmail.");
  }
  const endpoints = inboxEndpoints();
  const tokens = await exchangeGoogleCode({
    tokenUrl: endpoints.googleToken,
    clientId: secrets.clientId,
    clientSecret: secrets.clientSecret,
    code,
    codeVerifier: await decryptSecret(request.codeVerifierEnc),
    redirectUri: request.redirectUri,
  });
  if (!tokens.refreshToken) {
    throw new Error(
      "Google didn't give Handoff lasting access. Remove Handoff under your Google account's third-party access, then connect again."
    );
  }
  const account = await gmailConnector(endpoints.gmailApi).verify({
    accessToken: tokens.accessToken,
  });
  await saveSecrets(ctx, connectionId, withGoogleTokens(secrets, tokens));
  await ctx.runMutation(internal.customerInbox.activate, {
    connectionId,
    account,
  });
};

const webhookFor = async (
  ctx: ActionCtx,
  connectionId: Id<"customerConnections">
): Promise<{ verifyToken: string; webhookUrl: string }> => {
  const connection = await ctx.runQuery(
    internal.customerInbox.connectionForSync,
    { connectionId }
  );
  const publicId = await ctx.runQuery(internal.customerInbox.publicIdOf, {
    connectionId,
  });
  if (!(connection?.secretsEnc && publicId)) {
    throw new ConvexError("That account isn't connected.");
  }
  const secrets = await openSecrets(connection.secretsEnc);
  if (secrets.provider !== "whatsapp") {
    throw new ConvexError("Only WhatsApp needs a webhook.");
  }
  return {
    webhookUrl: webhookUrlOf(publicId),
    verifyToken: secrets.verifyToken,
  };
};

/** WhatsApp: the webhook URL and verify token to paste into the Meta app. */
export const webhookSetup = action({
  args: { connectionId: v.id("customerConnections") },
  returns: v.object({ webhookUrl: v.string(), verifyToken: v.string() }),
  handler: async (ctx, { connectionId }) => {
    const viewer = await requireManager(ctx);
    const owner = await ctx.runQuery(internal.customerInbox.organizationOf, {
      connectionId,
    });
    if (owner !== viewer.organizationId) {
      throw new ConvexError("That account isn't connected.");
    }
    return await webhookFor(ctx, connectionId);
  },
});
