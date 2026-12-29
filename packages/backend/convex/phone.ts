import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  action,
  env,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { hashToken, randomBase62 } from "./apiTokenModel";
import { currentAuthUser } from "./authUser";
import {
  deviceName,
  gatewayAddressValidator,
  isTokenHash,
  MAX_DEVICES,
  PAIRING_TTL_MS,
} from "./phoneModel";

// Handoff on your phone: Settings > Phone (public functions, the signed-in
// person) and the desktop host's gateway (internal, admin key). The design
// is in phoneModel.ts.

const PAIRING_TOKEN_LENGTH = 32;
/** Rows read per cleanup of a person's old codes. */
const PAIRINGS_PER_USER = 20;
/** The host writes lastSeenAt at most this often per device. */
const SEEN_EVERY_MS = 60_000;

const deviceView = v.object({
  id: v.id("phoneDevices"),
  name: v.string(),
  pairedAt: v.number(),
  lastSeenAt: v.union(v.number(), v.null()),
});

const gatewayView = v.object({
  addresses: v.array(gatewayAddressValidator),
  port: v.number(),
  fingerprint: v.string(),
  listening: v.boolean(),
});

const userDevices = (ctx: QueryCtx, userId: string) =>
  ctx.db
    .query("phoneDevices")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_DEVICES);

const gatewayRow = async (ctx: QueryCtx) =>
  await ctx.db.query("phoneGateway").first();

/** Settings > Phone: the gateway's addresses and this person's phones. */
export const status = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      gateway: v.union(v.null(), gatewayView),
      devices: v.array(deviceView),
    })
  ),
  handler: async (ctx) => {
    const user = await currentAuthUser(ctx);
    if (!user) {
      return null;
    }
    const [gateway, devices] = await Promise.all([
      gatewayRow(ctx),
      userDevices(ctx, String(user._id)),
    ]);
    return {
      gateway: gateway
        ? {
            addresses: gateway.addresses,
            port: gateway.port,
            fingerprint: gateway.fingerprint,
            listening: gateway.listening,
          }
        : null,
      devices: devices.map((device: Doc<"phoneDevices">) => ({
        id: device._id,
        name: device.name,
        pairedAt: device.pairedAt,
        lastSeenAt: device.lastSeenAt ?? null,
      })),
    };
  },
});

/** Stores a new code (hash only), replacing the person's unused ones. */
export const storePairing = internalMutation({
  args: { userId: v.string(), tokenHash: v.string(), expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, tokenHash, expiresAt }) => {
    const old = await ctx.db
      .query("phonePairings")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .take(PAIRINGS_PER_USER);
    for (const row of old) {
      // biome-ignore lint/performance/noAwaitInLoops: a few rows.
      await ctx.db.delete("phonePairings", row._id);
    }
    await ctx.db.insert("phonePairings", {
      userId,
      tokenHash,
      createdAt: Date.now(),
      expiresAt,
    });
    return null;
  },
});

/**
 * "Pair a phone": a one-time code for the QR code, good for 10 minutes.
 * An action, so the code comes from real randomness; only its hash is kept.
 */
export const startPairing = action({
  args: {},
  returns: v.object({ token: v.string(), expiresAt: v.number() }),
  handler: async (ctx) => {
    if (env.HANDOFF_DESKTOP !== "1") {
      throw new Error("Phones pair with the Handoff desktop app.");
    }
    const user = await currentAuthUser(ctx);
    if (!user) {
      throw new Error("Sign in to pair a phone.");
    }
    const token = randomBase62(PAIRING_TOKEN_LENGTH);
    const expiresAt = Date.now() + PAIRING_TTL_MS;
    await ctx.runMutation(internal.phone.storePairing, {
      userId: String(user._id),
      tokenHash: await hashToken(token),
      expiresAt,
    });
    return { token, expiresAt };
  },
});

/** Closing the QR code: the code stops working at once. */
export const cancelPairing = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const user = await currentAuthUser(ctx);
    if (!user) {
      return null;
    }
    const rows = await ctx.db
      .query("phonePairings")
      .withIndex("by_userId", (q) => q.eq("userId", String(user._id)))
      .take(PAIRINGS_PER_USER);
    for (const row of rows) {
      // biome-ignore lint/performance/noAwaitInLoops: a few rows.
      await ctx.db.delete("phonePairings", row._id);
    }
    return null;
  },
});

/** "Remove": the phone is refused from its next request on. */
export const removeDevice = mutation({
  args: { deviceId: v.id("phoneDevices") },
  returns: v.null(),
  handler: async (ctx, { deviceId }) => {
    const user = await currentAuthUser(ctx);
    if (!user) {
      throw new Error("Sign in to remove a phone.");
    }
    const device = await ctx.db.get("phoneDevices", deviceId);
    if (!device || device.userId !== String(user._id)) {
      return null;
    }
    await ctx.db.delete("phoneDevices", deviceId);
    return null;
  },
});

// ---- the desktop host's gateway (admin key) ---------------------------------

/** Whether the gateway should listen: a phone is paired or a code is live. */
export const gatewayWanted = internalQuery({
  args: { now: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { now }) => {
    const device = await ctx.db.query("phoneDevices").first();
    if (device) {
      return true;
    }
    const live = await ctx.db
      .query("phonePairings")
      .withIndex("by_usedAt_and_expiresAt", (q) =>
        q.eq("usedAt", undefined).gt("expiresAt", now)
      )
      .first();
    return live !== null;
  },
});

/** The host publishes where phones reach it (Settings shows it). */
export const setGateway = internalMutation({
  args: {
    addresses: v.array(gatewayAddressValidator),
    port: v.number(),
    fingerprint: v.string(),
    listening: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await gatewayRow(ctx);
    const fields = { ...args, updatedAt: Date.now() };
    if (row) {
      await ctx.db.replace("phoneGateway", row._id, fields);
    } else {
      await ctx.db.insert("phoneGateway", fields);
    }
    return null;
  },
});

/**
 * `/pair` on the gateway: redeems a code once and records the phone with
 * the hash of the credential the gateway hands it.
 */
export const redeemPairing = internalMutation({
  args: {
    tokenHash: v.string(),
    deviceTokenHash: v.string(),
    name: v.string(),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), deviceId: v.id("phoneDevices") }),
    v.object({ ok: v.literal(false), reason: v.string() })
  ),
  handler: async (ctx, { tokenHash, deviceTokenHash, name }) => {
    if (!(isTokenHash(tokenHash) && isTokenHash(deviceTokenHash))) {
      return { ok: false as const, reason: "malformed" };
    }
    const pairing = await ctx.db
      .query("phonePairings")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    const now = Date.now();
    if (!pairing) {
      return { ok: false as const, reason: "unknown" };
    }
    if (pairing.usedAt !== undefined) {
      return { ok: false as const, reason: "used" };
    }
    if (pairing.expiresAt <= now) {
      return { ok: false as const, reason: "expired" };
    }
    await ctx.db.patch("phonePairings", pairing._id, { usedAt: now });
    const devices = await userDevices(ctx, pairing.userId);
    if (devices.length >= MAX_DEVICES) {
      return { ok: false as const, reason: "too_many" };
    }
    const deviceId: Id<"phoneDevices"> = await ctx.db.insert("phoneDevices", {
      userId: pairing.userId,
      name: deviceName(name),
      tokenHash: deviceTokenHash,
      pairedAt: now,
      lastSeenAt: now,
    });
    return { ok: true as const, deviceId };
  },
});

/** Every gateway request: the device behind a credential, if still paired. */
export const checkDevice = internalQuery({
  args: { tokenHash: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      deviceId: v.id("phoneDevices"),
      lastSeenAt: v.union(v.number(), v.null()),
    })
  ),
  handler: async (ctx, { tokenHash }) => {
    if (!isTokenHash(tokenHash)) {
      return null;
    }
    const device = await ctx.db
      .query("phoneDevices")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    return device
      ? { deviceId: device._id, lastSeenAt: device.lastSeenAt ?? null }
      : null;
  },
});

/** "Last used" in Settings; the host calls it at most once a minute. */
export const touchDevice = internalMutation({
  args: { deviceId: v.id("phoneDevices") },
  returns: v.null(),
  handler: async (ctx, { deviceId }) => {
    const device = await ctx.db.get("phoneDevices", deviceId);
    const now = Date.now();
    if (device && now - (device.lastSeenAt ?? 0) >= SEEN_EVERY_MS) {
      await ctx.db.patch("phoneDevices", deviceId, { lastSeenAt: now });
    }
    return null;
  },
});
