import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { CLOSED_SIGNAL_TTL_MS, EVENT_TTL_MS, MAX_SOURCES } from "./signalModel";

// Signal retention and deletion (separate module so workspaces.ts doesn't
// import signalSources.ts): the hourly retention sweep (crons.ts), source
// removal and workspace deletion. Everything runs in batches of BATCH rows
// and reschedules itself until done.

const BATCH = 200;
const MAX_SECRETS = 10;

/**
 * Deletes a source and its secrets now; its signals and events go in
 * scheduled batches. Auto-setup sources get their vendor webhook torn down.
 */
export const removeSource = async (
  ctx: MutationCtx,
  source: Doc<"signalSources">
) => {
  const secrets = await ctx.db
    .query("signalSourceSecrets")
    .withIndex("by_sourceId", (q) => q.eq("sourceId", source._id))
    .take(MAX_SECRETS);
  const apiTokenEnc = secrets.find((row) => row.apiTokenEnc)?.apiTokenEnc;
  const integrationConnectionId = secrets.find(
    (row) => row.integrationConnectionId
  )?.integrationConnectionId;
  const { externalId } = source.setup;
  if (
    source.setup.mode === "auto" &&
    externalId &&
    (apiTokenEnc || integrationConnectionId)
  ) {
    await ctx.scheduler.runAfter(0, internal.signalSources.teardownVendor, {
      kind: source.kind,
      config: source.config,
      externalId,
      apiTokenEnc,
      integrationConnectionId,
    });
  }
  await Promise.all(
    secrets.map((row) => ctx.db.delete("signalSourceSecrets", row._id))
  );
  await ctx.db.delete("signalSources", source._id);
  await ctx.scheduler.runAfter(0, internal.signalCleanup.deleteSourceData, {
    sourceId: source._id,
  });
};

/** A removed source's events, then its signals, BATCH at a time. */
export const deleteSourceData = internalMutation({
  args: { sourceId: v.id("signalSources") },
  returns: v.null(),
  handler: async (ctx, { sourceId }) => {
    const events = await ctx.db
      .query("signalEvents")
      .withIndex("by_sourceId_and_deliveryId", (q) =>
        q.eq("sourceId", sourceId)
      )
      .take(BATCH);
    const signals =
      events.length < BATCH
        ? await ctx.db
            .query("signals")
            .withIndex("by_sourceId_and_fingerprint", (q) =>
              q.eq("sourceId", sourceId)
            )
            .take(BATCH - events.length)
        : [];
    await Promise.all([
      ...events.map((row) => ctx.db.delete("signalEvents", row._id)),
      ...signals.map((row) => ctx.db.delete("signals", row._id)),
    ]);
    if (events.length + signals.length >= BATCH) {
      await ctx.scheduler.runAfter(0, internal.signalCleanup.deleteSourceData, {
        sourceId,
      });
    }
    return null;
  },
});

/** Workspace deletion: every source (and, in batches, its data). */
export const deleteWorkspaceSignals = async (
  ctx: MutationCtx,
  organizationId: string
) => {
  const sources = await ctx.db
    .query("signalSources")
    .withIndex("by_organizationId_and_kind", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(MAX_SOURCES * 2);
  for (const source of sources) {
    // biome-ignore lint/performance/noAwaitInLoops: few sources; each schedules its own batches.
    await removeSource(ctx, source);
  }
};

/**
 * Hourly retention (crons.ts): events older than 7 days, resolved/ignored
 * signals not seen for 90 days. Reschedules itself while a batch is full.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.object({ events: v.number(), signals: v.number() }),
  handler: async (ctx) => {
    const now = Date.now();
    const events = await ctx.db
      .query("signalEvents")
      .withIndex("by_receivedAt", (q) => q.lt("receivedAt", now - EVENT_TTL_MS))
      .take(BATCH);
    const closedBefore = now - CLOSED_SIGNAL_TTL_MS;
    const half = BATCH / 2;
    const [resolved, ignored] = await Promise.all(
      (["resolved", "ignored"] as const).map((status) =>
        ctx.db
          .query("signals")
          .withIndex("by_status_and_lastSeenAt", (q) =>
            q.eq("status", status).lt("lastSeenAt", closedBefore)
          )
          .take(half)
      )
    );
    const signals = [...(resolved ?? []), ...(ignored ?? [])];
    await Promise.all([
      ...events.map((row) => ctx.db.delete("signalEvents", row._id)),
      ...signals.map((row) => ctx.db.delete("signals", row._id)),
    ]);
    const isFull =
      events.length >= BATCH ||
      (resolved?.length ?? 0) >= half ||
      (ignored?.length ?? 0) >= half;
    if (isFull) {
      await ctx.scheduler.runAfter(0, internal.signalCleanup.sweep, {});
    }
    return { events: events.length, signals: signals.length };
  },
});
