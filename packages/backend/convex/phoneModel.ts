import { v } from "convex/values";

/**
 * Handoff on your phone (desktop app only). The desktop host serves the web
 * app to paired phones over the local network (apps/desktop/host/src/
 * phone-gateway.ts); this is what it and Settings > Phone share.
 *
 * Pairing: Settings makes a one-time code (`phonePairings`, only its hash is
 * kept) and shows it as a QR code. The phone opens the gateway's `/pair`
 * with it; the gateway redeems it with the admin key and gives the phone its
 * own random credential (`phoneDevices`, hash only) in a cookie. Every
 * request through the gateway is checked against that table, so removing a
 * device in Settings shuts the phone out on its next request.
 */

/** How long a pairing code shown in Settings stays good. */
export const PAIRING_TTL_MS = 10 * 60 * 1000;

/** Paired devices per person (a handful of phones and tablets). */
export const MAX_DEVICES = 20;

/** Longest device name kept. */
export const DEVICE_NAME_MAX = 60;

export const phoneDeviceFields = {
  /** Better Auth user id of the person who paired it. */
  userId: v.string(),
  /** "iPhone", "Android phone"… from the browser that paired. */
  name: v.string(),
  /** Hex SHA-256 of the device's credential (the cookie holds the value). */
  tokenHash: v.string(),
  pairedAt: v.number(),
  /** Last request through the gateway, updated at most once a minute. */
  lastSeenAt: v.optional(v.number()),
};

export const phonePairingFields = {
  userId: v.string(),
  /** Hex SHA-256 of the one-time code in the QR code. */
  tokenHash: v.string(),
  createdAt: v.number(),
  expiresAt: v.number(),
  /** Set once a phone redeemed it: a code works once. */
  usedAt: v.optional(v.number()),
};

export const gatewayAddressValidator = v.object({
  address: v.string(),
  /** `lan`: same Wi-Fi. `tailnet`: Tailscale (works away from home). */
  kind: v.union(v.literal("lan"), v.literal("tailnet")),
});

export const phoneGatewayFields = {
  /** Addresses this computer can be reached at, best first. */
  addresses: v.array(gatewayAddressValidator),
  port: v.number(),
  /** SHA-256 of the gateway's certificate, `AB:CD:…`, to check on the phone. */
  fingerprint: v.string(),
  /** True while the gateway listens (a device is paired or a code is live). */
  listening: v.boolean(),
  updatedAt: v.number(),
};

const TOKEN_HASH_SHAPE = /^[0-9a-f]{64}$/u;

/** A hex SHA-256 as the host sends it. */
export const isTokenHash = (value: string): boolean =>
  TOKEN_HASH_SHAPE.test(value);

/** The name a device gets in the list: trimmed, never empty, bounded. */
export const deviceName = (raw: string): string => {
  const name = raw.trim().replace(/\s+/gu, " ").slice(0, DEVICE_NAME_MAX);
  return name || "Phone";
};
