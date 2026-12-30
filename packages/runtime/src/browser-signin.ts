/**
 * The sign-in hand-off (docs/browser.md "Sign-in"), the pure part (tests
 * import it). No site lists and no word lists:
 *
 * - The agent never types a password or asks for one: when a page wants a
 *   sign-in it calls `browser_request_signin` (a tool the proxy adds to the
 *   browser server's list and answers itself) with the site and why. Typing
 *   into a page that shows a password field is refused.
 * - That call waits: Handoff shows the person a card, brings the agent's tab
 *   to the front, and the person signs in there (2FA included). The call
 *   answers when the person says they're signed in, when Handoff sees the
 *   sign-in finish (`signinFinished`: the site's session cookies changed and
 *   the page no longer asks for a password or a code), when the person says
 *   not now, or after `BROWSER_SIGNIN_WAIT_MS`.
 * - The window's profile keeps the sign-in for later runs.
 */
import { BROWSER_SIGNIN_TOOL, siteOf } from "./browser-spec.ts";

const SITE_MAX = 80;
const REASON_MAX = 200;
const MS_PER_MINUTE = 60_000;

/** The tool as the agent sees it in `tools/list`. */
export const SIGNIN_TOOL = {
  name: BROWSER_SIGNIN_TOOL,
  title: "Ask the person to sign in",
  description:
    "Call this when a site asks you to sign in or log in (a sign-in page, a password or code field, a login wall in front of what you need), or puts a check in front of the page that only a person can pass (a CAPTCHA, \"confirm you're human\", a block page). Never type a password or a code, never try to solve or get around such a check, and never ask the person for one in chat: the person does it in your tab themselves, 2FA included, while this call waits. When it answers, go on in the same tab: the site stays signed in for later runs. If it says the person didn't, stop using that site; asking again for it in the same run is refused.",
  inputSchema: {
    type: "object",
    properties: {
      site: {
        type: "string",
        description:
          'The site to sign in to, as its address ("instagram.com", "admin.shopify.com").',
      },
      reason: {
        type: "string",
        description:
          'Why you need it, in one plain sentence the person reads ("to read this week\'s messages").',
      },
    },
    required: ["site", "reason"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
} as const;

/** What the agent asked for, cleaned. */
export interface SigninRequest {
  reason: string;
  site: string;
}

const str = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const clipped = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** The request in a call's arguments, or why it can't be used. */
export const signinRequestOf = (
  args: Record<string, unknown>,
  pageUrl: string | undefined
): SigninRequest | { error: string } => {
  const given = str(args.site);
  const site = siteOf(given) ?? (given ? given : siteOf(pageUrl ?? ""));
  const reason = str(args.reason);
  if (!site) {
    return { error: 'Say which site to sign in to in "site".' };
  }
  if (!reason) {
    return {
      error: 'Say in "reason", in one plain sentence, why you need to sign in.',
    };
  }
  return {
    site: clipped(site, SITE_MAX),
    reason: clipped(reason, REASON_MAX),
  };
};

/** Where a sign-in request is: waiting, then one of the ends. */
export const SIGNIN_STATES = [
  "waiting",
  "signed-in",
  "declined",
  "timed-out",
  "cancelled",
] as const;
export type SigninState = (typeof SIGNIN_STATES)[number];

/** What the runtime tells Convex about a sign-in request (its card). */
export interface SigninEvent {
  /** `signed-in` only: Handoff saw it finish (the person didn't say). */
  detected?: boolean;
  id: string;
  reason: string;
  site: string;
  state: SigninState;
}

/** The answer the agent reads when its request ends. */
export const signinAnswerText = (
  event: Pick<SigninEvent, "detected" | "site" | "state">,
  waitMs: number
): string => {
  const { site } = event;
  switch (event.state) {
    case "signed-in":
      return `${event.detected ? `Handoff saw the sign-in to ${site} finish` : `The person says they're signed in to ${site}`}. Go on in the same tab: take a snapshot (or open the page you needed again) and carry on. The sign-in stays in the browser for later runs. If the page still asks to sign in, call browser_request_signin again; never type a password or a code yourself.`;
    case "declined":
      return `The person chose not to sign in to ${site} now. Stop using ${site}: don't type a password, don't ask for one in chat and don't look for another way in. Finish what you can without it, then end your turn and say in one line that it needs a sign-in to ${site}.`;
    case "timed-out":
      return `Nobody signed in to ${site} within ${Math.round(waitMs / MS_PER_MINUTE)} minutes. Stop using ${site}: don't type a password or ask for one. Finish what you can without it, then end your turn and say in one line that it needs a sign-in to ${site}.`;
    case "cancelled":
      return `The sign-in request for ${site} was cancelled. Don't type a password or ask for one; end your turn and say it needs a sign-in to ${site}.`;
    default:
      return `Waiting for the person to sign in to ${site}.`;
  }
};

/** A JSON-RPC tool result (`isError` for a request that can't wait). */
export const signinResult = (
  id: unknown,
  text: string,
  isError = false
): string =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: id ?? null,
    result: {
      content: [{ type: "text", text: isError ? `### Error\n${text}` : text }],
      ...(isError ? { isError: true } : {}),
    },
  });

/** What a page shows, read over CDP (`PAGE_FIELDS_SCRIPT`, cookies). */
export interface PageProbe {
  /** A visible field for a short numeric code (2FA, a texted code). */
  code: boolean;
  /** The site's HttpOnly cookies, `name=value` sorted (session cookies). */
  cookies: string;
  /** A visible password field, or a one-time-code one. */
  secret: boolean;
  url: string;
}

const CODE_MIN = 4;
const CODE_MAX = 8;

/**
 * Runs in the page: `{ secret, code }`. HTML's own meaning, not words: a
 * password input, `autocomplete="one-time-code"`, or a short numeric field
 * (a 4 to 8 digit code).
 */
export const PAGE_FIELDS_SCRIPT = `(() => {
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  };
  let secret = false;
  let code = false;
  for (const el of document.querySelectorAll("input")) {
    if (!shown(el)) continue;
    if (el.type === "password" || el.autocomplete === "one-time-code") secret = true;
    const numeric = el.inputMode === "numeric" || el.type === "tel" || el.type === "number";
    if (numeric && el.maxLength >= ${CODE_MIN} && el.maxLength <= ${CODE_MAX}) code = true;
  }
  return { secret, code };
})()`;

const withoutHash = (url: string): string => url.split("#")[0] ?? url;

/**
 * Whether the person finished signing in, from the agent's tab before the
 * request and now: the site's session cookies changed, the page asks for no
 * password or code any more, and it moved on (or it asked for one before).
 * Checked twice in a row before the call answers.
 */
export const signinFinished = (before: PageProbe, now: PageProbe): boolean =>
  now.cookies !== before.cookies &&
  !(now.secret || now.code) &&
  (withoutHash(now.url) !== withoutHash(before.url) || before.secret);

/**
 * Ends after which the same run doesn't ask again for that site: the person
 * said not now, or nobody came. A run that asked once and was turned down
 * asking again is a loop (the person gets card after card).
 */
export const SIGNIN_FINAL_STATES: ReadonlySet<SigninState> = new Set([
  "declined",
  "timed-out",
]);

/** The refusal of a repeat request for a site this run was turned down on. */
export const signinRepeatRefusal = (site: string, state: SigninState): string =>
  `You already asked the person to sign in to ${site} in this run and ${state === "declined" ? "they chose not to" : "nobody answered in time"}: nothing was shown to them again. Stop using ${site}. Finish what you can without it, then end your turn and say in one line that it needs the person in ${site} (a sign-in or a check only they can pass). They can ask you again in a new message.`;

/** Under a tool's answer when the page asks for a password or a code. */
export const SIGNIN_NOTE =
  "### Sign-in needed\nThis page asks for a password or a code. Don't type one and don't ask the person for it in chat: call browser_request_signin with the site and why you need it. The person signs in here, in your tab, while you wait.";

/** Why typing on such a page is refused. */
export const SECRET_PAGE_REFUSAL =
  "This page asks for a password or a code, and signing in is the person's to do: nothing was typed. Call browser_request_signin with the site and why you need it; the person signs in in your tab while you wait.";

/** The minutes a wait lasts, for the person's words. */
export const waitMinutes = (waitMs: number): number =>
  Math.max(1, Math.round(waitMs / MS_PER_MINUTE));
