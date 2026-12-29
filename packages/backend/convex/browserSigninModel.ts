import type { Infer } from "convex/values";
import { v } from "convex/values";

// The browser's sign-in hand-off (docs/browser.md "Sign-in"), Convex's side.
// Pure module: the web app imports it too.
//
// When a page wants a sign-in the agent calls `browser_request_signin`; the
// desktop runtime holds that call, brings the agent's tab to the front and
// reports the request here on an `items` run callback (`signin`, same shape
// as packages/runtime/src/browser-signin.ts SigninEvent). The thread gets one
// card per request ("Sign in to instagram.com so Marketing can continue"),
// updated as the request ends; the card's buttons answer through the runtime
// (browser.answerSignin).

export const SIGNIN_STATES = [
  "waiting",
  "signed-in",
  "declined",
  "timed-out",
  "cancelled",
] as const;
export type SigninState = (typeof SIGNIN_STATES)[number];

export const signinStateValidator = v.union(
  v.literal("waiting"),
  v.literal("signed-in"),
  v.literal("declined"),
  v.literal("timed-out"),
  v.literal("cancelled")
);

/** The runtime's report of one request (a run callback's `signin`). */
export const signinEventValidator = v.object({
  id: v.string(),
  site: v.string(),
  reason: v.string(),
  state: signinStateValidator,
  /** `signed-in` only: Handoff saw it finish (the person didn't say). */
  detected: v.optional(v.boolean()),
});
export type SigninEvent = Infer<typeof signinEventValidator>;

/** The card on a `browser-signin` thread event. */
export const signinCardValidator = v.object({
  id: v.string(),
  site: v.string(),
  reason: v.string(),
  state: signinStateValidator,
  detected: v.optional(v.boolean()),
  /** The run that asked (the buttons answer it). */
  sessionId: v.id("sessions"),
  resolvedAt: v.optional(v.number()),
});
export type SigninCard = Infer<typeof signinCardValidator>;

const MAX_ID = 64;
const MAX_SITE = 80;
const MAX_REASON = 200;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim().length > 0
    ? value.trim().slice(0, max)
    : undefined;

/** A run callback's `signin`, validated; undefined when malformed. */
export const parseSigninEvent = (raw: unknown): SigninEvent | undefined => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return;
  }
  const record = raw as Record<string, unknown>;
  const id = text(record.id, MAX_ID);
  const site = text(record.site, MAX_SITE);
  const reason = text(record.reason, MAX_REASON) ?? "";
  const state = SIGNIN_STATES.find((item) => item === record.state);
  if (!(id && site && state)) {
    return;
  }
  return {
    id,
    site,
    reason,
    state,
    ...(record.detected === true ? { detected: true } : {}),
  };
};

/** The thread line under the card, after the agent's name. */
export const signinEventText = (site: string): string =>
  `needs you to sign in to ${site}`;

/** The agent's activity line while a request is in this state. */
export const signinActivity = (event: SigninEvent): string => {
  switch (event.state) {
    case "waiting":
      return `Waiting for you to sign in to ${event.site}`;
    case "signed-in":
      return `Signed in to ${event.site}`;
    default:
      return `Not signed in to ${event.site}`;
  }
};
