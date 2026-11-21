import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Capability } from "./permissions";
import { CAPABILITY_IDS } from "./permissions";

// API tokens for the Handoff MCP server (docs/handoff-mcp-design.md,
// "Auth"). Pure module (validators and helpers only) so schema.ts can import
// it; apiTokens.ts holds the functions. Only the SHA-256 of a token is
// stored; the plain token is shown once.
//
// - `user` tokens (`hnd_…`) belong to a workspace member. Scopes: `read`
//   (read tools only) or `write` (writes the member holds the capability
//   for, re-checked on every call).
// - `session` tokens (`hnds_…`) are minted per worker turn for one harness
//   session: worker tools only, deleted when the next turn's token is
//   minted or the session ends, and refused once the session is over.

export const USER_TOKEN_PREFIX = "hnd_";
export const SESSION_TOKEN_PREFIX = "hnds_";
const TOKEN_BODY_LENGTH = 32;
/** Random characters of the token shown in lists ("hnd_AbC1…"). */
const TOKEN_DISPLAY_CHARS = 4;

export const TOKEN_NAME_MAX = 60;
export const TOKEN_EXPIRY_DAYS = [7, 30, 90, 365] as const;
export const DEFAULT_TOKEN_EXPIRY_DAYS = 90;
export const DAY_MS = 24 * 60 * 60 * 1000;
/** Worker session tokens: a turn rarely runs longer (each turn mints a new one). */
export const SESSION_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
/** `lastUsedAt` is written at most this often per token. */
export const LAST_USED_RESOLUTION_MS = 60 * 1000;
/** Tokens a member may hold in one workspace (revoked ones included). */
export const MAX_USER_TOKENS = 50;

export const tokenAccessValidator = v.union(
  v.literal("read"),
  v.literal("write")
);
export type TokenAccess = Infer<typeof tokenAccessValidator>;

export const apiTokenFields = {
  organizationId: v.string(),
  /** The member (user tokens) or the session's run-as member, if any. */
  userId: v.string(),
  name: v.string(),
  /** The first characters of the token, for lists ("hnd_AbC1"). */
  prefix: v.string(),
  /** Hex SHA-256 of the whole token. */
  hash: v.string(),
  /** `read` | `write` for user tokens; `worker` for session tokens. */
  scopes: v.array(v.string()),
  kind: v.union(v.literal("user"), v.literal("session")),
  sessionId: v.optional(v.id("sessions")),
  createdAt: v.number(),
  expiresAt: v.optional(v.number()),
  lastUsedAt: v.optional(v.number()),
  revokedAt: v.optional(v.number()),
};

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/** Largest multiple of 62 below 256: bytes at or above it are redrawn (no bias). */
const UNBIASED_LIMIT = 248;

/** `length` random base62 characters (Web Crypto; call it from an action). */
export const randomBase62 = (length: number): string => {
  let out = "";
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const byte of bytes) {
      if (byte < UNBIASED_LIMIT && out.length < length) {
        out += BASE62[byte % BASE62.length];
      }
    }
  }
  return out;
};

export const generateToken = (kind: "user" | "session"): string =>
  `${kind === "user" ? USER_TOKEN_PREFIX : SESSION_TOKEN_PREFIX}${randomBase62(TOKEN_BODY_LENGTH)}`;

/** Hex SHA-256 (what the table stores and `by_hash` looks up). */
export const hashToken = async (token: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token)
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

const TOKEN_SHAPE = /^hnds?_[0-9A-Za-z]{32}$/u;

/** Whether a bearer value looks like one of our tokens (cheap pre-check). */
export const isTokenShape = (token: string): boolean => TOKEN_SHAPE.test(token);

/** What lists show of a token: its kind prefix and first random characters. */
export const displayPrefix = (token: string): string =>
  token.slice(0, token.indexOf("_") + 1 + TOKEN_DISPLAY_CHARS);

/**
 * Registry scopes for a user token: `read` stays read-only; `write` grants
 * every capability scope, which `requireCapability` intersects with what
 * the member holds at call time (so a downgrade applies at once).
 */
export const actorScopes = (scopes: readonly string[]): string[] =>
  scopes.includes("write")
    ? ["read", ...(CAPABILITY_IDS as readonly Capability[])]
    : ["read"];

// ---- Where worker containers reach /mcp -------------------------------------------

const TRAILING_SLASHES = /\/+$/u;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);
/**
 * The docker host as local harness containers (alchemy dev / workerd) see it:
 * workerd adds `host.docker.internal:host-gateway` to the containers it starts.
 */
export const DEV_DOCKER_HOST = "host.docker.internal";

const parseUrl = (raw: string): URL | null => {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
};

const endpointOf = (base: string) =>
  `${base.replace(TRAILING_SLASHES, "")}/mcp`;

/**
 * The /mcp URL handed to worker sessions, or null (no Handoff server; the
 * worker ends with a plain note). In order:
 * 1. the public URL when it's https (MCP_PUBLIC_URL / SIGNALS_PUBLIC_URL /
 *    CONVEX_SITE_URL, see mcpEndpointUrl);
 * 2. HANDOFF_MCP_INTERNAL_URL (a base URL; plain http is fine: it never
 *    leaves the docker host), "off" disables it;
 * 3. local dev (CONVEX_SITE_URL on localhost): the same port on the docker
 *    host, `http://host.docker.internal:3211/mcp`.
 * Workspace MCP servers stay https-only; this applies to the handoff server.
 */
export const resolveWorkerMcpUrl = (options: {
  internalUrl?: string;
  publicEndpoint: string;
  siteUrl: string;
}): string | null => {
  if (options.publicEndpoint.startsWith("https://")) {
    return options.publicEndpoint;
  }
  const internal = options.internalUrl?.trim();
  if (internal === "off") {
    return null;
  }
  if (internal) {
    const url = parseUrl(internal);
    return url && (url.protocol === "http:" || url.protocol === "https:")
      ? endpointOf(internal)
      : null;
  }
  const site = parseUrl(options.siteUrl);
  if (!(site && LOCAL_HOSTS.has(site.hostname))) {
    return null;
  }
  return `http://${DEV_DOCKER_HOST}${site.port ? `:${site.port}` : ""}/mcp`;
};
