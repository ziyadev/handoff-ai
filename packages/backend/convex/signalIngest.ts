import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx } from "./_generated/server";
import { env, internalMutation, internalQuery } from "./_generated/server";
import { decryptSecret, randomToken } from "./integrationCrypto";
import { routeFeedback } from "./prFeedback";
import { rateLimiter } from "./ratelimits";
import { decide } from "./signalMatch";
import type {
  NormalizedEvent,
  Severity,
  SignalSourceKind,
} from "./signalModel";
import {
  EVENT_EXCERPT_BYTES,
  GROUP_WINDOW_MS,
  LAST_EVENT_THROTTLE_MS,
  MAX_BODY_BYTES,
  MAX_EVENTS_PER_DELIVERY,
  normalizedEventValidator,
  SEVERITY_RANK,
  SIGNAL_EXCERPT_BYTES,
  sanitizeEvent,
  signalSourceKindValidator,
  sourceStatusValidator,
  truncateUtf8,
} from "./signalModel";
import { adapterFor } from "./signalVendors/index";
import type { VendorAdapter, VendorRequest } from "./signalVendors/types";
import { NormalizeError } from "./signalVendors/types";
import { webhookAdapter } from "./signalVendors/webhook";
import { parseCiEvent } from "./threadCi";

// Ingestion (docs/signals-design.md section 3):
// 1. HTTP action (`handleSignalDelivery`, `handleGithubDelivery`): size check
//    (413), source lookup (404), verify (401), normalize with the vendor
//    adapter (400 on malformed bodies).
// 2. `ingest`: rate limits (429 + Retry-After), dedupe on delivery id (200
//    `duplicate`), append `signalEvents`, schedule `process` (202).
// 3. `process`: group by source + fingerprint, match the lead's rules, record
//    the decision.

export const SIGNALS_IN_PREFIX = "/signals/in/";
export const SIGNALS_GITHUB_PATH = "/signals/github";
/** Set by `signalSources.sendTest`: verify + normalize as a generic webhook. */
export const TEST_HEADER = "x-handoff-test";
const PUBLIC_ID = /^[A-Za-z0-9_-]{8,64}$/u;
const TRAILING_SLASHES = /\/+$/u;
const MAX_INSTALLATION_SOURCES = 20;

/** Ingest URL of a source (null for app-level sources, i.e. GitHub). */
export const ingestUrl = (
  kind: SignalSourceKind,
  publicId: string
): string | null => {
  if (kind === "github") {
    return null;
  }
  const base = (env.SIGNALS_PUBLIC_URL || env.CONVEX_SITE_URL).replace(
    TRAILING_SLASHES,
    ""
  );
  return `${base}${SIGNALS_IN_PREFIX}${publicId}`;
};

// ---- Internal functions --------------------------------------------------------

const ingestSourceValidator = v.object({
  sourceId: v.id("signalSources"),
  organizationId: v.string(),
  kind: signalSourceKindValidator,
  status: sourceStatusValidator,
  signingSecretEnc: v.union(v.string(), v.null()),
});

/** The source behind `/signals/in/<publicId>` with its encrypted secret. */
export const forIngest = internalQuery({
  args: { publicId: v.string() },
  returns: v.union(ingestSourceValidator, v.null()),
  handler: async (ctx, { publicId }) => {
    const source = await ctx.db
      .query("signalSources")
      .withIndex("by_publicId", (q) => q.eq("publicId", publicId))
      .unique();
    if (!source) {
      return null;
    }
    const secret = await ctx.db
      .query("signalSourceSecrets")
      .withIndex("by_sourceId", (q) => q.eq("sourceId", source._id))
      .first();
    return {
      sourceId: source._id,
      organizationId: source.organizationId,
      kind: source.kind,
      status: source.status,
      signingSecretEnc: secret?.signingSecretEnc ?? null,
    };
  },
});

/** GitHub sources of every workspace linked to a GitHub App installation. */
export const forGithubInstallation = internalQuery({
  args: { installationId: v.number() },
  returns: v.array(ingestSourceValidator),
  handler: async (ctx, { installationId }) => {
    const links = await ctx.db
      .query("githubInstallations")
      .withIndex("by_installationId", (q) =>
        q.eq("installationId", installationId)
      )
      .take(MAX_INSTALLATION_SOURCES);
    const organizations = [...new Set(links.map((row) => row.organizationId))];
    const sources = await Promise.all(
      organizations.map((organizationId) =>
        ctx.db
          .query("signalSources")
          .withIndex("by_organizationId_and_kind", (q) =>
            q.eq("organizationId", organizationId).eq("kind", "github")
          )
          .first()
      )
    );
    return sources
      .filter((source): source is Doc<"signalSources"> => source !== null)
      .map((source) => ({
        sourceId: source._id,
        organizationId: source.organizationId,
        kind: source.kind,
        status: source.status,
        signingSecretEnc: null,
      }));
  },
});

const ingestResultValidator = v.union(
  v.object({ status: v.literal("accepted"), events: v.number() }),
  v.object({ status: v.literal("duplicate") }),
  v.object({ status: v.literal("dropped") }),
  v.object({ status: v.literal("rate_limited"), retryAfterMs: v.number() })
);
export type IngestResult =
  | { events: number; status: "accepted" }
  | { retryAfterMs: number; status: "rate_limited" }
  | { status: "dropped" }
  | { status: "duplicate" };

const limitIngest = async (
  ctx: MutationCtx,
  source: Doc<"signalSources">,
  count: number
): Promise<number | null> => {
  const perSource = await rateLimiter.limit(ctx, "signalIngest", {
    key: source._id,
    count,
  });
  if (!perSource.ok) {
    return perSource.retryAfter;
  }
  const perWorkspace = await rateLimiter.limit(ctx, "signalIngestWorkspace", {
    key: source.organizationId,
    count,
  });
  return perWorkspace.ok ? null : perWorkspace.retryAfter;
};

/**
 * Appends a verified delivery's events: drops them for paused/removed
 * sources, dedupes on the delivery id, rate limits per source and workspace,
 * then schedules `process`.
 */
export const ingest = internalMutation({
  args: {
    sourceId: v.id("signalSources"),
    deliveryId: v.string(),
    events: v.array(normalizedEventValidator),
    payloadExcerpt: v.string(),
    test: v.optional(v.boolean()),
  },
  returns: ingestResultValidator,
  handler: async (ctx, args): Promise<IngestResult> => {
    const source = await ctx.db.get("signalSources", args.sourceId);
    if (!source || source.status === "paused") {
      return { status: "dropped" };
    }
    const duplicate = await ctx.db
      .query("signalEvents")
      .withIndex("by_sourceId_and_deliveryId", (q) =>
        q.eq("sourceId", source._id).eq("deliveryId", args.deliveryId)
      )
      .first();
    if (duplicate) {
      return { status: "duplicate" };
    }
    const events = args.events.slice(0, MAX_EVENTS_PER_DELIVERY);
    if (events.length === 0) {
      return { status: "dropped" };
    }
    const retryAfterMs = await limitIngest(ctx, source, events.length);
    if (retryAfterMs !== null) {
      return { status: "rate_limited", retryAfterMs };
    }
    const now = Date.now();
    const payloadExcerpt = truncateUtf8(
      args.payloadExcerpt,
      EVENT_EXCERPT_BYTES
    );
    const eventIds = await Promise.all(
      events.map((event, seq) =>
        ctx.db.insert("signalEvents", {
          organizationId: source.organizationId,
          sourceId: source._id,
          deliveryId: args.deliveryId,
          seq,
          receivedAt: now,
          normalized: sanitizeEvent(event, now),
          payloadExcerpt,
          state: "queued",
          test: args.test,
        })
      )
    );
    const isStale =
      source.lastEventAt === undefined ||
      now - source.lastEventAt >= LAST_EVENT_THROTTLE_MS;
    // A verified delivery proves the vendor side is set up (GitHub sources
    // created before the App was installed, for instance).
    const isNowSetUp = source.status === "needs-setup";
    if (isStale || isNowSetUp) {
      await ctx.db.patch("signalSources", source._id, {
        lastEventAt: now,
        ...(isNowSetUp ? { status: "active" as const } : {}),
      });
    }
    await ctx.scheduler.runAfter(0, internal.signalIngest.process, {
      eventIds,
    });
    return { status: "accepted", events: eventIds.length };
  },
});

// ---- Grouping ------------------------------------------------------------------

/**
 * What a new occurrence does to the latest signal with its fingerprint:
 * ignored -> `increment` (stays ignored); open/acknowledged seen within 24h
 * -> `increment`; resolved or stale -> `new` (re-matched).
 */
export const groupAction = (
  latest: Pick<Doc<"signals">, "lastSeenAt" | "status"> | null,
  receivedAt: number
): "increment" | "new" => {
  if (!latest) {
    return "new";
  }
  if (latest.status === "ignored") {
    return "increment";
  }
  const isOpen = latest.status === "open" || latest.status === "acknowledged";
  return isOpen && receivedAt - latest.lastSeenAt <= GROUP_WINDOW_MS
    ? "increment"
    : "new";
};

const maxSeverity = (a: Severity, b: Severity): Severity =>
  SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;

/** Matched rules that open a thread (threadDispatch.fromSignal). */
const OPENS_THREAD = new Set(["open-thread", "hand-off", "notify"]);
export const opensThread = (decision: Doc<"signals">["decision"]) =>
  decision.kind === "matched" &&
  decision.action !== undefined &&
  OPENS_THREAD.has(decision.action);

const scheduleDispatch = async (ctx: MutationCtx, signalId: Id<"signals">) => {
  await ctx.scheduler.runAfter(0, internal.threadDispatch.fromSignal, {
    signalId,
  });
};

const statusFor = (action: string | undefined) =>
  action === "ignore" ? ("ignored" as const) : ("open" as const);
const dispatchFor = (action: string | undefined) =>
  action === "ignore" ? ("none" as const) : ("pending" as const);

const incrementSignal = async (
  ctx: MutationCtx,
  latest: Doc<"signals">,
  event: Doc<"signalEvents">,
  source: Doc<"signalSources">
) => {
  const normalized: NormalizedEvent = event.normalized;
  const occurrenceCount = latest.occurrenceCount + 1;
  const patch: Partial<Doc<"signals">> = {
    ...normalized,
    severity: maxSeverity(latest.severity, normalized.severity),
    lastSeenAt: Math.max(latest.lastSeenAt, event.receivedAt),
    occurrenceCount,
    payloadExcerpt: truncateUtf8(event.payloadExcerpt, SIGNAL_EXCERPT_BYTES),
  };
  // `occurrences` clauses can start matching as a group grows.
  if (latest.decision.kind === "unmatched" && latest.status !== "ignored") {
    const decision = await decide(
      ctx,
      source.organizationId,
      source.kind,
      { event: normalized, occurrences: occurrenceCount },
      Date.now()
    );
    if (decision.kind === "matched") {
      patch.decision = decision;
      patch.dispatch = dispatchFor(decision.action);
      patch.status = statusFor(decision.action);
    }
  }
  await ctx.db.patch("signals", latest._id, patch);
  if (patch.decision && opensThread(patch.decision) && !latest.threadId) {
    await scheduleDispatch(ctx, latest._id);
  }
  return latest._id;
};

const createSignal = async (
  ctx: MutationCtx,
  event: Doc<"signalEvents">,
  source: Doc<"signalSources">
) => {
  const normalized: NormalizedEvent = event.normalized;
  const decision = await decide(
    ctx,
    source.organizationId,
    source.kind,
    { event: normalized, occurrences: 1 },
    Date.now()
  );
  const signalId = await ctx.db.insert("signals", {
    ...normalized,
    organizationId: source.organizationId,
    sourceId: source._id,
    source: source.kind,
    firstSeenAt: event.receivedAt,
    lastSeenAt: event.receivedAt,
    occurrenceCount: 1,
    status: statusFor(decision.action),
    payloadExcerpt: truncateUtf8(event.payloadExcerpt, SIGNAL_EXCERPT_BYTES),
    decision,
    dispatch: dispatchFor(decision.action),
  });
  if (opensThread(decision)) {
    await scheduleDispatch(ctx, signalId);
  }
  return signalId;
};

const processEvent = async (ctx: MutationCtx, eventId: Id<"signalEvents">) => {
  const event = await ctx.db.get("signalEvents", eventId);
  if (event?.state !== "queued") {
    return;
  }
  const source = await ctx.db.get("signalSources", event.sourceId);
  if (!source) {
    await ctx.db.patch("signalEvents", event._id, { state: "dropped" });
    return;
  }
  const latest = await ctx.db
    .query("signals")
    .withIndex("by_sourceId_and_fingerprint", (q) =>
      q
        .eq("sourceId", source._id)
        .eq("fingerprint", event.normalized.fingerprint)
    )
    .order("desc")
    .first();
  if (latest && groupAction(latest, event.receivedAt) === "increment") {
    const signalId = await incrementSignal(ctx, latest, event, source);
    await ctx.db.patch("signalEvents", event._id, {
      signalId,
      state: "grouped",
    });
    return;
  }
  const signalId = await createSignal(ctx, event, source);
  await ctx.db.patch("signalEvents", event._id, {
    signalId,
    state: "created",
  });
};

/** Groups queued events into signals and records routing decisions, in order. */
export const process = internalMutation({
  args: { eventIds: v.array(v.id("signalEvents")) },
  returns: v.null(),
  handler: async (ctx, { eventIds }) => {
    for (const eventId of eventIds) {
      // biome-ignore lint/performance/noAwaitInLoops: in order, events of one delivery may share a fingerprint.
      await processEvent(ctx, eventId);
    }
    return null;
  },
});

// ---- HTTP ----------------------------------------------------------------------

const reply = (status: number, body: Record<string, unknown>) =>
  Response.json(body, { status });
const failure = (status: number, code: string, message: string) =>
  reply(status, { error: { code, message } });

/** Raw body, or null when it exceeds MAX_BODY_BYTES. */
const readBody = async (request: Request): Promise<string | null> => {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return null;
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) {
    return null;
  }
  return new TextDecoder().decode(bytes);
};

const parseJson = (body: string): { ok: true; value: unknown } | null => {
  try {
    return { ok: true, value: JSON.parse(body) };
  } catch {
    return null;
  }
};

type IngestSource = typeof ingestSourceValidator.type;

interface Delivery {
  adapter: VendorAdapter;
  now: number;
  payload: unknown;
  request: VendorRequest;
  test: boolean;
}

const normalizeDelivery = ({
  adapter,
  payload,
  request,
  now,
}: Delivery): NormalizedEvent[] | Response => {
  try {
    return adapter
      .normalize(payload, request, now)
      .slice(0, MAX_EVENTS_PER_DELIVERY)
      .map((event) => sanitizeEvent(event, now));
  } catch (error) {
    const message =
      error instanceof NormalizeError ? error.message : "Unreadable payload.";
    if (!(error instanceof NormalizeError)) {
      console.warn("signals: normalize failed", adapter.kind, error);
    }
    return failure(400, "invalid_body", message);
  }
};

/** Steps 2-3 for one verified delivery to one source. */
const acceptDelivery = async (
  ctx: Pick<ActionCtx, "runMutation">,
  source: IngestSource,
  delivery: Delivery
): Promise<Response> => {
  if (source.status === "paused") {
    return reply(202, { status: "dropped" });
  }
  const events = normalizeDelivery(delivery);
  if (events instanceof Response) {
    return events;
  }
  if (events.length === 0) {
    return reply(202, { status: "ignored" });
  }
  const deliveryId =
    delivery.adapter.deliveryId(delivery.request, delivery.payload) ??
    `auto:${delivery.now}:${randomToken(9)}`;
  const result: IngestResult = await ctx.runMutation(
    internal.signalIngest.ingest,
    {
      sourceId: source.sourceId,
      deliveryId,
      events,
      payloadExcerpt: truncateUtf8(delivery.request.body, EVENT_EXCERPT_BYTES),
      test: delivery.test || undefined,
    }
  );
  switch (result.status) {
    case "accepted":
      return reply(202, { status: "accepted", events: result.events });
    case "duplicate":
      return reply(200, { status: "duplicate" });
    case "dropped":
      return reply(202, { status: "dropped" });
    default: {
      const seconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
      return Response.json(
        { error: { code: "rate_limited", message: "Too many events." } },
        { status: 429, headers: { "Retry-After": String(seconds) } }
      );
    }
  }
};

const tooLarge = () =>
  failure(413, "too_large", `Body exceeds ${MAX_BODY_BYTES} bytes.`);

/** POST /signals/in/<publicId>: per-source webhooks (every kind but GitHub). */
export const handleSignalDelivery = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  request: Request
): Promise<Response> => {
  const url = new URL(request.url);
  const publicId = url.pathname.slice(SIGNALS_IN_PREFIX.length);
  if (!PUBLIC_ID.test(publicId)) {
    return failure(404, "not_found", "Unknown source.");
  }
  const body = await readBody(request);
  if (body === null) {
    return tooLarge();
  }
  const source: IngestSource | null = await ctx.runQuery(
    internal.signalIngest.forIngest,
    { publicId }
  );
  const test = request.headers.has(TEST_HEADER);
  const adapter = test ? webhookAdapter : source && adapterFor(source.kind);
  if (!(source?.signingSecretEnc && adapter)) {
    return failure(404, "not_found", "Unknown source.");
  }
  const now = Date.now();
  const vendorRequest: VendorRequest = { body, headers: request.headers, url };
  const secret = await decryptSecret(source.signingSecretEnc);
  const verified = await adapter.verify(vendorRequest, secret, now);
  if (!verified.ok) {
    return failure(401, "unauthorized", verified.reason);
  }
  const parsed = parseJson(body);
  if (!parsed) {
    return failure(400, "invalid_body", "Body must be JSON.");
  }
  return await acceptDelivery(ctx, source, {
    adapter,
    now,
    payload: parsed.value,
    request: vendorRequest,
    test,
  });
};

/**
 * Thread CI routing (threadCi.ts): runs and PR events on a session's work
 * branch. Best effort: a failure here never changes the signal response.
 */
const routeCiToThreads = async (
  ctx: Pick<ActionCtx, "runMutation">,
  eventName: string | null,
  payload: unknown
) => {
  const event = parseCiEvent(eventName, payload);
  if (event) {
    try {
      await ctx.runMutation(internal.threadCi.onGithubEvent, { event });
    } catch (error) {
      console.warn("signals: thread CI routing failed", error);
    }
  }
  // PR reviews and comments for watched PRs (prFeedback.ts).
  try {
    await routeFeedback(ctx, eventName, payload);
  } catch (error) {
    console.warn("signals: PR feedback routing failed", error);
  }
};

/**
 * POST /signals/github: the GitHub App webhook (one endpoint and env secret
 * for every workspace), routed to each workspace's GitHub source by
 * `installation.id`. 404 until the `github` adapter and its secret exist.
 */
export const handleGithubDelivery = async (
  ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
  request: Request
): Promise<Response> => {
  const adapter = adapterFor("github");
  const secret = adapter?.app?.secret();
  if (!(adapter?.app && secret)) {
    return failure(404, "not_found", "GitHub signals are not configured.");
  }
  const body = await readBody(request);
  if (body === null) {
    return tooLarge();
  }
  const url = new URL(request.url);
  const now = Date.now();
  const vendorRequest: VendorRequest = { body, headers: request.headers, url };
  const verified = await adapter.verify(vendorRequest, secret, now);
  if (!verified.ok) {
    return failure(401, "unauthorized", verified.reason);
  }
  const parsed = parseJson(body);
  if (!parsed) {
    return failure(400, "invalid_body", "Body must be JSON.");
  }
  await routeCiToThreads(
    ctx,
    request.headers.get("x-github-event"),
    parsed.value
  );
  const installationId = adapter.app.installationId(parsed.value);
  if (installationId === null) {
    return reply(202, { status: "ignored" });
  }
  const sources: IngestSource[] = await ctx.runQuery(
    internal.signalIngest.forGithubInstallation,
    { installationId }
  );
  if (sources.length === 0) {
    return reply(202, { status: "ignored" });
  }
  const responses = await Promise.all(
    sources.map((source) =>
      acceptDelivery(ctx, source, {
        adapter,
        now,
        payload: parsed.value,
        request: vendorRequest,
        test: false,
      })
    )
  );
  // GitHub retries non-2xx; report the most severe outcome.
  return responses.reduce((worst, item) =>
    item.status > worst.status ? item : worst
  );
};
