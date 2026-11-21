import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { useSyncExternalStore } from "react";

// Data for Settings > API tokens and Settings > MCP server: the member's own
// tokens, the Handoff MCP endpoint and the tools it offers member tokens.

export type TokenView = FunctionReturnType<typeof api.apiTokens.list>[number];
export type McpToolView = FunctionReturnType<
  typeof api.apiTokens.tools
>[number];
export type TokenAccess = TokenView["access"];

export const apiTokensQuery = convexQuery(api.apiTokens.list, {});
export const mcpEndpointQuery = convexQuery(api.apiTokens.endpoint, {});
export const mcpToolsQuery = convexQuery(api.apiTokens.tools, {});

export const TOKEN_PLACEHOLDER = "<token>";
const DAY_MS = 86_400_000;
const EXPIRES_SOON_DAYS = 7;

/** Whether a token still works (not revoked, not expired). */
export const isLiveToken = (token: TokenView, now: number): boolean =>
  token.revokedAt === null &&
  (token.expiresAt === null || token.expiresAt > now);

/** Whether a live token stops working within a week. */
export const expiresSoon = (token: TokenView, now: number): boolean =>
  token.expiresAt !== null &&
  token.expiresAt - now < EXPIRES_SOON_DAYS * DAY_MS;

// ---- The token shown once ----------------------------------------------------------
//
// A new token's secret exists only in the `create` response. It is kept here,
// in memory, so the MCP server page can fill it into the install snippets
// right after it was made (also when it was made on the API tokens page). It
// is never persisted, and is cleared when the reveal dialog is dismissed, when
// the member hides it, and when they leave the MCP server page.

export interface RevealedToken {
  id: Id<"apiTokens">;
  name: string;
  token: string;
}

let revealed: RevealedToken | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const snapshot = () => revealed;
const serverSnapshot = () => null;

export const revealToken = (token: RevealedToken) => {
  revealed = token;
  emit();
};

export const clearRevealedToken = () => {
  if (revealed !== null) {
    revealed = null;
    emit();
  }
};

/** The just-created token whose secret is still on screen, if any. */
export const useRevealedToken = (): RevealedToken | null =>
  useSyncExternalStore(subscribe, snapshot, serverSnapshot);
