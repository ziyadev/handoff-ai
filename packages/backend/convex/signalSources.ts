import type { Infer } from "convex/values";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import {
  action,
  env,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { SIGNALS_IN_PREFIX } from "./httpPaths";
import {
  decryptSecret,
  encryptSecret,
  INTEGRATION_KEY_VERSION,
  randomToken,
} from "./integrationCrypto";
import { viewConnection } from "./integrations";
import { accessTokenFor, canRefresh } from "./integrationTokens";
import { hasCapability } from "./permissions";
import type { SignalActor } from "./signalAccess";
import {
  enforceSignalLimit,
  requireSignalManager,
  signalReader,
} from "./signalAccess";
import { removeSource } from "./signalCleanup";
import type { IngestResult } from "./signalIngest";
import { ingestUrl, TEST_HEADER } from "./signalIngest";
import type {
  CreatedSource,
  SignalSourceKind,
  SignalSourceView,
  SourceConfig,
  SourceStatus,
} from "./signalModel";
import {
  checkSourceConfig,
  createdSourceValidator,
  MAX_SOURCES,
  SOURCE_KIND_LABELS,
  sendTestResultValidator,
  signalError,
  signalSourceKindValidator,
  signalSourceViewValidator,
  sourceConfigValidator,
  sourceStatusValidator,
  VENDOR_SECRET_KINDS,
} from "./signalModel";
import { adapterFor } from "./signalVendors/index";
import { VendorHttpError } from "./signalVendors/normalize";
import {
  POSTHOG_CLOUD_HOSTS,
  posthogProjects,
} from "./signalVendors/posthogSetup";
import { IDEMPOTENCY_HEADER, signWebhookBody } from "./signalVendors/webhook";
import { checkName } from "./teamModel";
import { resolveActive } from "./workspaces";

// Signal sources (docs/signals-design.md sections 1 and 4): where signals
// come from. Reads: any member. Writes: `signal:manage`. Secrets are
// generated and encrypted in actions (Web Crypto randomness), returned once
// by `create`/`rotateSecret`, and never by a query.

const SECRET_MIN = 8;
const SECRET_MAX = 512;
const RESPONSE_EXCERPT = 1000;
const ERROR_MAX = 500;
const PUBLIC_ID_BYTES = 18;
const SECRET_BYTES = 24;
const HINT_LENGTH = 4;
const HTTP_UNAUTHORIZED = 401;
const TRAILING_SLASHES = /\/+$/u;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

const generateSecret = () => `whsec_${randomToken(SECRET_BYTES)}`;
const hintOf = (secret: string) => secret.slice(-HINT_LENGTH);

const isLocalUrl = (url: string) => {
  const { hostname } = new URL(url);
  return LOCAL_HOSTS.has(hostname) || hostname.endsWith(".localhost");
};

/** encryptSecret with a user-facing error when the key isn't configured. */
const encrypt = async (plaintext: string): Promise<string> => {
  try {
    return await encryptSecret(plaintext);
  } catch (error) {
    console.error("signals: encryptSecret failed", error);
    throw signalError(
      "unavailable",
      "Secret storage isn't configured on this deployment (INTEGRATIONS_ENC_KEY)."
    );
  }
};

/** A user-facing message for a failed vendor call (ConvexError data or Error). */
const failureMessage = (error: unknown, fallback: string): string => {
  if (error instanceof ConvexError) {
    const message = (error.data as { message?: unknown } | null)?.message;
    if (typeof message === "string") {
      return message;
    }
    return typeof error.data === "string" ? error.data : fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
};

const checkSecret = (secret: string): string => {
  const trimmed = secret.trim();
  if (trimmed.length < SECRET_MIN || trimmed.length > SECRET_MAX) {
    throw signalError(
      "invalid",
      `The secret must be ${SECRET_MIN}-${SECRET_MAX} characters.`
    );
  }
  return trimmed;
};

/** Generated secret, or null when the vendor generates it (pasted back later). */
const defaultSecret = (kind: SignalSourceKind): string | null =>
  VENDOR_SECRET_KINDS.includes(kind) ? null : generateSecret();

export const toView = (doc: Doc<"signalSources">): SignalSourceView => ({
  _id: doc._id,
  _creationTime: doc._creationTime,
  kind: doc.kind,
  name: doc.name,
  status: doc.status,
  setup: doc.setup,
  config: doc.config,
  url: ingestUrl(doc.kind, doc.publicId),
  secretHint: doc.secretHint,
  secretRotatedAt: doc.secretRotatedAt,
  lastEventAt: doc.lastEventAt,
  createdBy: doc.createdBy,
});

export const requireOwnedSource = async (
  ctx: QueryCtx | MutationCtx,
  actor: SignalActor,
  id: Id<"signalSources">
): Promise<Doc<"signalSources">> => {
  const source = await ctx.db.get("signalSources", id);
  if (!source || source.organizationId !== actor.organizationId) {
    throw signalError("not_found", "Source not found.");
  }
  return source;
};

const findSecret = async (
  ctx: QueryCtx | MutationCtx,
  sourceId: Id<"signalSources">
) =>
  await ctx.db
    .query("signalSourceSecrets")
    .withIndex("by_sourceId", (q) => q.eq("sourceId", sourceId))
    .first();

// ---- Queries ------------------------------------------------------------------------

/** Sources of the active workspace (no secrets). */
export const list = query({
  args: {},
  returns: v.array(signalSourceViewValidator),
  handler: async (ctx) => {
    const actor = await signalReader(ctx);
    if (!actor) {
      return [];
    }
    const rows = await ctx.db
      .query("signalSources")
      .withIndex("by_organizationId_and_kind", (q) =>
        q.eq("organizationId", actor.organizationId)
      )
      .take(MAX_SOURCES);
    return rows
      .sort((a, b) => a._creationTime - b._creationTime)
      .map((row) => toView(row));
  },
});

/** Where vendors reach ingest URLs, and whether that base is publicly reachable. */
export const ingestBase = query({
  args: {},
  returns: v.object({ baseUrl: v.string(), isPublic: v.boolean() }),
  handler: async (ctx) => {
    await signalReader(ctx);
    const baseUrl = (env.SIGNALS_PUBLIC_URL || env.CONVEX_SITE_URL).replace(
      TRAILING_SLASHES,
      ""
    );
    return { baseUrl, isPublic: !isLocalUrl(baseUrl) };
  },
});

// ---- Internal writes (called by the actions below) ---------------------------------

const setupModeValidator = v.union(
  v.literal("manual"),
  v.literal("auto"),
  v.literal("app")
);

const initialStatus = async (
  ctx: MutationCtx,
  organizationId: string,
  mode: "app" | "auto" | "manual",
  hasSecret: boolean
): Promise<SourceStatus> => {
  if (mode === "app") {
    const installation = await ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q.eq("organizationId", organizationId)
      )
      .first();
    return installation ? "active" : "needs-setup";
  }
  if (mode === "auto") {
    return "needs-setup";
  }
  return hasSecret ? "active" : "needs-setup";
};

const insertSourceArgs = {
  kind: signalSourceKindValidator,
  name: v.string(),
  config: sourceConfigValidator,
  publicId: v.string(),
  mode: setupModeValidator,
  signingSecretEnc: v.optional(v.string()),
  secretHint: v.optional(v.string()),
  apiTokenEnc: v.optional(v.string()),
  integrationConnectionId: v.optional(v.id("integrationConnections")),
};
const insertSourceValidator = v.object(insertSourceArgs);
type InsertSource = Infer<typeof insertSourceValidator> & {
  revealExpiresAt?: number;
  revealTokenHash?: string;
};

/** Inserts a source (+ its encrypted secrets); the caller checked access. */
const insertSourceRow = async (
  ctx: MutationCtx,
  actor: SignalActor,
  args: InsertSource
): Promise<Id<"signalSources">> => {
  const existing = await ctx.db
    .query("signalSources")
    .withIndex("by_organizationId_and_kind", (q) =>
      q.eq("organizationId", actor.organizationId)
    )
    .take(MAX_SOURCES);
  if (existing.length >= MAX_SOURCES) {
    throw signalError(
      "limit",
      `A workspace can have up to ${MAX_SOURCES} sources.`
    );
  }
  if (args.mode === "app" && existing.some((row) => row.kind === args.kind)) {
    throw signalError(
      "invalid",
      `${SOURCE_KIND_LABELS[args.kind]} is already connected.`
    );
  }
  const id = await ctx.db.insert("signalSources", {
    organizationId: actor.organizationId,
    kind: args.kind,
    name: checkName(args.name),
    publicId: args.publicId,
    status: await initialStatus(
      ctx,
      actor.organizationId,
      args.mode,
      args.signingSecretEnc !== undefined
    ),
    setup: { mode: args.mode },
    config: checkSourceConfig(args.config),
    secretHint: args.secretHint,
    createdBy: actor.userId,
  });
  if (args.signingSecretEnc !== undefined) {
    await ctx.db.insert("signalSourceSecrets", {
      organizationId: actor.organizationId,
      sourceId: id,
      signingSecretEnc: args.signingSecretEnc,
      apiTokenEnc: args.apiTokenEnc,
      integrationConnectionId: args.integrationConnectionId,
      keyVersion: INTEGRATION_KEY_VERSION,
      revealTokenHash: args.revealTokenHash,
      revealExpiresAt: args.revealExpiresAt,
    });
  }
  return id;
};

/** Inserts a source (+ its encrypted secrets) for `signal:manage` members. */
export const insertSource = internalMutation({
  args: insertSourceArgs,
  returns: v.id("signalSources"),
  handler: async (ctx, args) =>
    await insertSourceRow(ctx, await requireSignalManager(ctx), args),
});

/**
 * Handoff tools: inserts a manual source for an actor the tool layer already
 * checked (`signal:manage`), with a one-time reveal token for its secret.
 */
export const insertSourceAs = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    source: insertSourceValidator,
    revealTokenHash: v.string(),
    revealExpiresAt: v.number(),
  },
  returns: v.id("signalSources"),
  handler: async (ctx, { organizationId, userId, source, ...reveal }) => {
    const actor = { organizationId, userId };
    await enforceSignalLimit(ctx, "signalSourceWrite", actor);
    return await insertSourceRow(ctx, actor, { ...source, ...reveal });
  },
});

/** Replaces a manual source's signing secret (rotate, or paste a vendor's). */
export const replaceSecret = internalMutation({
  args: {
    id: v.id("signalSources"),
    signingSecretEnc: v.string(),
    secretHint: v.string(),
    generated: v.boolean(),
  },
  returns: v.object({ kind: signalSourceKindValidator, publicId: v.string() }),
  handler: async (ctx, args) => {
    const actor = await requireSignalManager(ctx);
    const source = await requireOwnedSource(ctx, actor, args.id);
    if (source.setup.mode !== "manual") {
      throw signalError(
        "invalid",
        source.setup.mode === "auto"
          ? "Remove and reconnect this source to change its secret."
          : "This source has no secret of its own."
      );
    }
    if (args.generated && VENDOR_SECRET_KINDS.includes(source.kind)) {
      throw signalError(
        "invalid",
        `${SOURCE_KIND_LABELS[source.kind]} generates this secret: rotate it there and paste the new one.`
      );
    }
    const secret = await findSecret(ctx, source._id);
    if (secret) {
      await ctx.db.patch("signalSourceSecrets", secret._id, {
        signingSecretEnc: args.signingSecretEnc,
        keyVersion: INTEGRATION_KEY_VERSION,
      });
    } else {
      await ctx.db.insert("signalSourceSecrets", {
        organizationId: source.organizationId,
        sourceId: source._id,
        signingSecretEnc: args.signingSecretEnc,
        keyVersion: INTEGRATION_KEY_VERSION,
      });
    }
    await ctx.db.patch("signalSources", source._id, {
      secretHint: args.secretHint,
      secretRotatedAt: Date.now(),
      ...(source.status === "needs-setup" ? { status: "active" as const } : {}),
    });
    return { kind: source.kind, publicId: source.publicId };
  },
});

/** Records the outcome of a vendor auto-setup (`connect*`). */
export const saveSetup = internalMutation({
  args: {
    id: v.id("signalSources"),
    externalId: v.optional(v.string()),
    config: v.optional(sourceConfigValidator),
    signingSecretEnc: v.optional(v.string()),
    secretHint: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const source = await ctx.db.get("signalSources", args.id);
    if (!source) {
      return null;
    }
    if (args.signingSecretEnc !== undefined) {
      const secret = await findSecret(ctx, source._id);
      if (secret) {
        await ctx.db.patch("signalSourceSecrets", secret._id, {
          signingSecretEnc: args.signingSecretEnc,
        });
      }
    }
    await ctx.db.patch("signalSources", source._id, {
      status: args.error === undefined ? "active" : "error",
      setup: {
        mode: source.setup.mode,
        externalId: args.externalId ?? source.setup.externalId,
        error: args.error?.slice(0, ERROR_MAX),
      },
      config: args.config
        ? checkSourceConfig({ ...source.config, ...args.config })
        : source.config,
      ...(args.secretHint === undefined ? {} : { secretHint: args.secretHint }),
    });
    return null;
  },
});

const testTargetValidator = v.object({
  kind: signalSourceKindValidator,
  publicId: v.string(),
  signingSecretEnc: v.union(v.string(), v.null()),
});
export interface TestTarget {
  kind: SignalSourceKind;
  publicId: string;
  signingSecretEnc: string | null;
}

const testTargetOf = async (
  ctx: MutationCtx,
  actor: SignalActor,
  id: Id<"signalSources">
): Promise<TestTarget> => {
  const source = await requireOwnedSource(ctx, actor, id);
  const secret = await findSecret(ctx, source._id);
  return {
    kind: source.kind,
    publicId: source.publicId,
    signingSecretEnc: secret?.signingSecretEnc ?? null,
  };
};

/** What `sendTest` needs (rate limited as `signalTest`). */
export const prepareTest = internalMutation({
  args: { id: v.id("signalSources") },
  returns: testTargetValidator,
  handler: async (ctx, { id }) =>
    await testTargetOf(ctx, await requireSignalManager(ctx, "signalTest"), id),
});

/** Handoff tools: `prepareTest` for an actor the tool layer already checked. */
export const prepareTestAs = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    id: v.id("signalSources"),
  },
  returns: testTargetValidator,
  handler: async (ctx, { organizationId, userId, id }) => {
    const actor = { organizationId, userId };
    await enforceSignalLimit(ctx, "signalTest", actor);
    return await testTargetOf(ctx, actor, id);
  },
});

/** How an auto-setup source talks to the vendor: an API key or an OAuth connection. */
type VendorAuth =
  | { kind: "api-key"; token: string }
  | { connectionId: Id<"integrationConnections">; kind: "integration" };

/**
 * Runs `call` with a vendor token. OAuth connections use the integration's
 * token (refreshed when it is about to expire), and once more after a forced
 * refresh when the vendor answers 401.
 */
const withVendorToken = async <T>(
  ctx: ActionCtx,
  auth: VendorAuth,
  call: (token: string) => Promise<T>
): Promise<T> => {
  if (auth.kind === "api-key") {
    return await call(auth.token);
  }
  const token = await accessTokenFor(ctx, auth.connectionId);
  try {
    return await call(token);
  } catch (error) {
    const unauthorized =
      error instanceof VendorHttpError && error.status === HTTP_UNAUTHORIZED;
    if (!(unauthorized && (await canRefresh(ctx, auth.connectionId)))) {
      throw error;
    }
    return await call(
      await accessTokenFor(ctx, auth.connectionId, { forceRefresh: true })
    );
  }
};

/** Removes what a vendor auto-setup created (best effort). */
export const teardownVendor = internalAction({
  args: {
    kind: signalSourceKindValidator,
    config: sourceConfigValidator,
    externalId: v.string(),
    apiTokenEnc: v.optional(v.string()),
    integrationConnectionId: v.optional(v.id("integrationConnections")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { kind, config, externalId, apiTokenEnc } = args;
    const adapter = adapterFor(kind);
    const teardown = adapter?.teardown;
    if (!teardown) {
      return null;
    }
    try {
      let auth: VendorAuth;
      if (apiTokenEnc) {
        auth = { kind: "api-key", token: await decryptSecret(apiTokenEnc) };
      } else if (args.integrationConnectionId) {
        auth = {
          kind: "integration",
          connectionId: args.integrationConnectionId,
        };
      } else {
        return null;
      }
      await withVendorToken(ctx, auth, (apiToken) =>
        teardown({ apiToken, config, externalId })
      );
    } catch (error) {
      console.warn("signals: vendor teardown failed", kind, externalId, error);
    }
    return null;
  },
});

// ---- Public writes ------------------------------------------------------------------

const REVEAL_TTL_MS = 15 * 60 * 1000;
const REVEAL_TOKEN_BYTES = 24;

/** SHA-256 hex (reveal tokens are stored hashed). */
const sha256Hex = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

/**
 * Creates a source. Returns its ingest URL and the generated signing secret,
 * shown once. Sentry: omit `signingSecret` (the source is `needs-setup`
 * until `setSigningSecret` stores Sentry's Client Secret) or pass it here.
 * GitHub: app-level, no URL or secret (active once GitHub is connected).
 */
export const create = action({
  args: {
    kind: signalSourceKindValidator,
    name: v.string(),
    config: sourceConfigValidator,
    signingSecret: v.optional(v.string()),
  },
  returns: createdSourceValidator,
  handler: async (ctx, args): Promise<CreatedSource> => {
    const config = checkSourceConfig(args.config);
    const publicId = randomToken(PUBLIC_ID_BYTES);
    if (args.kind === "github") {
      const id: Id<"signalSources"> = await ctx.runMutation(
        internal.signalSources.insertSource,
        { kind: args.kind, name: args.name, config, publicId, mode: "app" }
      );
      return { id, url: null, secret: null };
    }
    const provided =
      args.signingSecret === undefined
        ? undefined
        : checkSecret(args.signingSecret);
    const secret = provided ?? defaultSecret(args.kind);
    const id: Id<"signalSources"> = await ctx.runMutation(
      internal.signalSources.insertSource,
      {
        kind: args.kind,
        name: args.name,
        config,
        publicId,
        mode: "manual",
        signingSecretEnc: secret ? await encrypt(secret) : undefined,
        secretHint: secret ? hintOf(secret) : undefined,
      }
    );
    return {
      id,
      url: ingestUrl(args.kind, publicId),
      // A secret the user pasted isn't echoed back.
      secret: provided === undefined ? secret : null,
    };
  },
});

export interface RevealableSource {
  id: Id<"signalSources">;
  revealExpiresAt: number;
  /** Web link where a `signal:manage` member sees the secret once. */
  revealUrl: string;
  url: string | null;
}

/**
 * Handoff tools (`sources_create_webhook`): creates a manual source with a
 * generated secret that never leaves the backend in a tool result. The
 * secret is stored encrypted with a one-time reveal token (15 min); the
 * result carries the ingest URL and the reveal link. The caller checked
 * `signal:manage`.
 */
export const createSourceWithReveal = async (
  ctx: ActionCtx,
  actor: SignalActor,
  args: { config: SourceConfig; kind: SignalSourceKind; name: string }
): Promise<RevealableSource> => {
  if (args.kind === "github" || VENDOR_SECRET_KINDS.includes(args.kind)) {
    throw signalError(
      "invalid",
      `${SOURCE_KIND_LABELS[args.kind]} sources are set up from Signals > Sources.`
    );
  }
  const config = checkSourceConfig(args.config);
  const publicId = randomToken(PUBLIC_ID_BYTES);
  const secret = generateSecret();
  const revealToken = randomToken(REVEAL_TOKEN_BYTES);
  const revealExpiresAt = Date.now() + REVEAL_TTL_MS;
  const id: Id<"signalSources"> = await ctx.runMutation(
    internal.signalSources.insertSourceAs,
    {
      organizationId: actor.organizationId,
      userId: actor.userId,
      source: {
        kind: args.kind,
        name: args.name,
        config,
        publicId,
        mode: "manual",
        signingSecretEnc: await encrypt(secret),
        secretHint: hintOf(secret),
      },
      revealTokenHash: await sha256Hex(revealToken),
      revealExpiresAt,
    }
  );
  const site = env.SITE_URL.replace(TRAILING_SLASHES, "");
  const params = new URLSearchParams({ source: id, token: revealToken });
  return {
    id,
    url: ingestUrl(args.kind, publicId),
    revealUrl: `${site}/signals/reveal?${params.toString()}`,
    revealExpiresAt,
  };
};

/** Consumes a reveal token (one use, unexpired) and returns the encrypted secret. */
export const consumeReveal = internalMutation({
  args: { id: v.id("signalSources"), tokenHash: v.string() },
  returns: v.string(),
  handler: async (ctx, { id, tokenHash }) => {
    const actor = await requireSignalManager(ctx);
    const source = await requireOwnedSource(ctx, actor, id);
    const secret = await findSecret(ctx, source._id);
    const valid =
      secret?.revealTokenHash !== undefined &&
      secret.revealTokenHash === tokenHash &&
      (secret.revealExpiresAt ?? 0) > Date.now();
    if (!(valid && secret)) {
      throw signalError(
        "not_found",
        "This reveal link has expired or was already used. Rotate the secret to get a new one."
      );
    }
    await ctx.db.patch("signalSourceSecrets", secret._id, {
      revealTokenHash: undefined,
      revealExpiresAt: undefined,
    });
    return secret.signingSecretEnc;
  },
});

/**
 * Shows a secret an agent created once (the reveal link from
 * `sources_create_webhook`). `signal:manage`; the token works one time.
 */
export const revealSecret = action({
  args: { id: v.id("signalSources"), token: v.string() },
  returns: v.object({ secret: v.string() }),
  handler: async (ctx, { id, token }) => {
    const signingSecretEnc: string = await ctx.runMutation(
      internal.signalSources.consumeReveal,
      { id, tokenHash: await sha256Hex(token) }
    );
    return { secret: await decryptSecret(signingSecretEnc) };
  },
});

/** New generated signing secret for a manual source (shown once). */
export const rotateSecret = action({
  args: { id: v.id("signalSources") },
  returns: createdSourceValidator,
  handler: async (ctx, { id }): Promise<CreatedSource> => {
    const secret = generateSecret();
    const { kind, publicId } = await ctx.runMutation(
      internal.signalSources.replaceSecret,
      {
        id,
        signingSecretEnc: await encrypt(secret),
        secretHint: hintOf(secret),
        generated: true,
      }
    );
    return { id, url: ingestUrl(kind, publicId), secret };
  },
});

/** Stores a vendor-generated signing secret (Sentry Client Secret, ...). */
export const setSigningSecret = action({
  args: { id: v.id("signalSources"), secret: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, secret }) => {
    const checked = checkSecret(secret);
    await ctx.runMutation(internal.signalSources.replaceSecret, {
      id,
      signingSecretEnc: await encrypt(checked),
      secretHint: hintOf(checked),
      generated: false,
    });
    return null;
  },
});

/** Pauses or resumes a source (no-op when unchanged); the caller checked access. */
export const setSourceStatus = async (
  ctx: MutationCtx,
  source: Doc<"signalSources">,
  status: "active" | "paused"
): Promise<void> => {
  if (source.status === status) {
    return;
  }
  if (source.status === "needs-setup" && status === "active") {
    throw signalError("invalid", "Finish setting up this source first.");
  }
  await ctx.db.patch("signalSources", source._id, { status });
};

/** Pause (deliveries are answered 202 and dropped) or resume a source. */
export const setStatus = mutation({
  args: {
    id: v.id("signalSources"),
    status: v.union(v.literal("active"), v.literal("paused")),
  },
  returns: v.null(),
  handler: async (ctx, { id, status }) => {
    const actor = await requireSignalManager(ctx);
    const source = await requireOwnedSource(ctx, actor, id);
    await setSourceStatus(ctx, source, status);
    return null;
  },
});

/** Deletes a source, its secrets, signals and events (vendor webhook torn down). */
export const remove = mutation({
  args: { id: v.id("signalSources") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const actor = await requireSignalManager(ctx);
    const source = await requireOwnedSource(ctx, actor, id);
    await removeSource(ctx, source);
    return null;
  },
});

const testPayload = (id: Id<"signalSources">) => ({
  kind: "test",
  title: "Test event from Handoff",
  summary: "Sent from Signals > Sources to check that delivery works.",
  severity: "info",
  fingerprint: `test:${id}`,
  attributes: { test: true },
});

/**
 * Posts a signed synthetic event to the source's own ingest route (the same
 * path vendors use) and returns what the route answered. GitHub sources have
 * no per-source route: the event is ingested directly. Shared by `sendTest`
 * and the Handoff tools.
 */
export const deliverTest = async (
  ctx: ActionCtx,
  id: Id<"signalSources">,
  target: TestTarget
): Promise<{ body: string; status: number }> => {
  const body = JSON.stringify(testPayload(id));
  const now = Date.now();
  if (target.kind === "github") {
    const result: IngestResult = await ctx.runMutation(
      internal.signalIngest.ingest,
      {
        sourceId: id,
        deliveryId: `test:${randomToken(9)}`,
        events: [{ ...testPayload(id), severity: "info", occurredAt: now }],
        payloadExcerpt: body,
        test: true,
      }
    );
    const status = result.status === "accepted" ? 202 : 200;
    return { status, body: JSON.stringify(result) };
  }
  if (!target.signingSecretEnc) {
    throw signalError("invalid", "Finish setting up this source first.");
  }
  const secret = await decryptSecret(target.signingSecretEnc);
  const base = env.CONVEX_SITE_URL.replace(TRAILING_SLASHES, "");
  const response = await fetch(
    `${base}${SIGNALS_IN_PREFIX}${target.publicId}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-handoff-signature": await signWebhookBody(secret, body, now),
        [TEST_HEADER]: "1",
        [IDEMPOTENCY_HEADER]: `test:${randomToken(9)}`,
      },
      body,
    }
  );
  return {
    status: response.status,
    body: (await response.text()).slice(0, RESPONSE_EXCERPT),
  };
};

/**
 * Posts a signed synthetic event to the source's own ingest route (the same
 * path vendors use) and returns what the route answered. GitHub sources have
 * no per-source route: the event is ingested directly.
 */
export const sendTest = action({
  args: { id: v.id("signalSources") },
  returns: sendTestResultValidator,
  handler: async (ctx, { id }): Promise<{ body: string; status: number }> => {
    const target: TestTarget = await ctx.runMutation(
      internal.signalSources.prepareTest,
      { id }
    );
    return await deliverTest(ctx, id, target);
  },
});

// ---- Vendor auto-setup ------------------------------------------------------------------

const connectResultValidator = v.object({
  id: v.id("signalSources"),
  status: sourceStatusValidator,
  error: v.optional(v.string()),
});
interface ConnectResult {
  error?: string;
  id: Id<"signalSources">;
  status: SourceStatus;
}

/**
 * Creates an auto-setup source and asks the vendor adapter to create the
 * vendor-side webhook pointing at it. Needs a public URL (SIGNALS_PUBLIC_URL):
 * vendors can't reach localhost.
 */
const connectVendor = async (
  ctx: ActionCtx,
  kind: SignalSourceKind,
  name: string | undefined,
  config: SourceConfig,
  auth: VendorAuth
): Promise<ConnectResult> => {
  const adapter = adapterFor(kind);
  const label = SOURCE_KIND_LABELS[kind];
  if (!adapter?.setup) {
    throw signalError(
      "unavailable",
      `${label} auto-setup isn't available yet.`
    );
  }
  const publicId = randomToken(PUBLIC_ID_BYTES);
  const url = ingestUrl(kind, publicId);
  if (!url || isLocalUrl(url)) {
    throw signalError(
      "unavailable",
      `${label} can't reach a localhost URL. Start the dev stack with a tunnel (SIGNALS_PUBLIC_URL).`
    );
  }
  const token = auth.kind === "api-key" ? auth.token.trim() : null;
  if (token === "") {
    throw signalError("invalid", "An API key is required.");
  }
  const checkedConfig = checkSourceConfig(config);
  const secret = generateSecret();
  const [signingSecretEnc, apiTokenEnc] = await Promise.all([
    encrypt(secret),
    token === null ? undefined : encrypt(token),
  ]);
  const id: Id<"signalSources"> = await ctx.runMutation(
    internal.signalSources.insertSource,
    {
      kind,
      name: name?.trim() || label,
      config: checkedConfig,
      publicId,
      mode: "auto",
      signingSecretEnc,
      secretHint: hintOf(secret),
      apiTokenEnc,
      integrationConnectionId:
        auth.kind === "integration" ? auth.connectionId : undefined,
    }
  );
  const { setup } = adapter;
  try {
    const result = await withVendorToken(
      ctx,
      token === null ? auth : { kind: "api-key", token },
      (apiToken) => setup({ apiToken, config: checkedConfig, secret, url })
    );
    await ctx.runMutation(internal.signalSources.saveSetup, {
      id,
      externalId: result.externalId,
      config: result.config,
      signingSecretEnc: result.signingSecret
        ? await encrypt(result.signingSecret)
        : undefined,
      secretHint: result.signingSecret
        ? hintOf(result.signingSecret)
        : undefined,
    });
    return { id, status: "active" };
  } catch (error) {
    const message = failureMessage(error, `${label} setup failed.`);
    await ctx.runMutation(internal.signalSources.saveSetup, {
      id,
      error: message,
    });
    return { id, status: "error", error: message.slice(0, ERROR_MAX) };
  }
};

/** PostHog: creates a webhook destination (hog function) for error tracking. */
export const connectPosthog = action({
  args: {
    name: v.optional(v.string()),
    host: v.string(),
    projectId: v.string(),
    apiKey: v.string(),
  },
  returns: connectResultValidator,
  handler: async (ctx, { name, host, projectId, apiKey }) =>
    await connectVendor(
      ctx,
      "posthog",
      name,
      { host, projectId },
      { kind: "api-key", token: apiKey }
    ),
});

// ---- Sign in with the vendor (OAuth integration) ---------------------------------------
//
// Instead of an API key, auto-setup can use the vendor's OAuth integration
// connection (Integrations, integrationOAuth.ts): the source stores only the
// connection id; tokens stay encrypted in integrationCredentials and are
// refreshed there. PostHog: the integration's grant includes `project:read`,
// `organization:read` and `hog_function:write`, and PostHog's API accepts it.

/**
 * An OAuth connection of `integrationId` that the viewer can see, when they
 * may manage signal sources; null otherwise.
 */
export const usableConnection = internalQuery({
  args: {
    connectionId: v.id("integrationConnections"),
    integrationId: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      health: v.union(v.literal("healthy"), v.literal("auth-expired")),
    })
  ),
  handler: async (ctx, { connectionId, integrationId }) => {
    const current = await resolveActive(ctx);
    if (
      !(current?.access && hasCapability(current.permissions, "signal:manage"))
    ) {
      return null;
    }
    const connection = (await viewConnection(ctx, connectionId))?.connection;
    if (
      connection?.integrationId !== integrationId ||
      connection.authKind !== "oauth"
    ) {
      return null;
    }
    return { health: connection.health };
  },
});

const requireConnection = async (
  ctx: ActionCtx,
  connectionId: Id<"integrationConnections">,
  kind: SignalSourceKind
): Promise<VendorAuth> => {
  const label = SOURCE_KIND_LABELS[kind];
  const found: { health: "healthy" | "auth-expired" } | null =
    await ctx.runQuery(internal.signalSources.usableConnection, {
      connectionId,
      integrationId: kind,
    });
  if (!found) {
    throw signalError("not_found", `${label} isn't connected. Sign in again.`);
  }
  if (found.health === "auth-expired") {
    throw signalError(
      "invalid",
      `${label} authorization expired. Sign in again.`
    );
  }
  return { kind: "integration", connectionId };
};

const posthogProjectValidator = v.object({
  id: v.string(),
  name: v.string(),
  organization: v.string(),
});

/** PostHog projects the signed-in account can reach, and its cloud (US/EU). */
export const posthogProjectOptions = action({
  args: { connectionId: v.id("integrationConnections") },
  returns: v.object({
    host: v.string(),
    projects: v.array(posthogProjectValidator),
  }),
  handler: async (ctx, { connectionId }) => {
    const auth = await requireConnection(ctx, connectionId, "posthog");
    try {
      return await withVendorToken(ctx, auth, posthogProjects);
    } catch (error) {
      if (error instanceof ConvexError) {
        throw error;
      }
      throw signalError(
        "unavailable",
        failureMessage(error, "Couldn't list your PostHog projects.")
      );
    }
  },
});

/**
 * PostHog with the PostHog integration's OAuth token: creates the error
 * tracking destination in the picked project. `host` must be a PostHog cloud
 * (from `posthogProjectOptions`), so the token never goes anywhere else.
 */
export const connectPosthogWithIntegration = action({
  args: {
    name: v.optional(v.string()),
    connectionId: v.id("integrationConnections"),
    host: v.string(),
    projectId: v.string(),
  },
  returns: connectResultValidator,
  handler: async (ctx, { name, connectionId, host, projectId }) => {
    if (!(POSTHOG_CLOUD_HOSTS as readonly string[]).includes(host)) {
      throw signalError("invalid", "Unknown PostHog region.");
    }
    const auth = await requireConnection(ctx, connectionId, "posthog");
    return await connectVendor(
      ctx,
      "posthog",
      name,
      { host, projectId: projectId.trim() },
      auth
    );
  },
});

/** Vercel: creates a team webhook for failed deployments. */
export const connectVercel = action({
  args: {
    name: v.optional(v.string()),
    token: v.string(),
    teamId: v.optional(v.string()),
  },
  returns: connectResultValidator,
  handler: async (ctx, { name, token, teamId }) =>
    await connectVendor(ctx, "vercel", name, teamId ? { teamId } : {}, {
      kind: "api-key",
      token,
    }),
});

/** Linear: creates a webhook (admin API key) for issues. */
export const connectLinear = action({
  args: {
    name: v.optional(v.string()),
    apiKey: v.string(),
    teamId: v.optional(v.string()),
  },
  returns: connectResultValidator,
  handler: async (ctx, { name, apiKey, teamId }) =>
    await connectVendor(ctx, "linear", name, teamId ? { teamId } : {}, {
      kind: "api-key",
      token: apiKey,
    }),
});
