// Home's chat stays one mounted screen across the routes that show it:
// `/dashboard` (a new chat), `/chat/$chatId`, and, in the desktop app, behind
// the Settings window (`/settings/*`, a route that floats over the page it
// was opened from). A route change between them must not mount the chat
// again: its state (the message just sent, the thinking row, scroll) would
// start over, and what is on screen would blink and replay.

const SETTINGS_PREFIX = "/settings";
const HOME_PATH = "/dashboard";
const CHAT_PATH = /^\/chat\/(?<id>[^/?#]+)\/?$/u;
const QUERY_OR_HASH = /[?#]/u;

export const isSettingsPath = (pathname: string): boolean =>
  pathname === SETTINGS_PREFIX || pathname.startsWith(`${SETTINGS_PREFIX}/`);

/** The chat a path shows: an id, `null` for a new chat (Home), else undefined. */
const chatOfPath = (pathname: string): string | null | undefined => {
  if (pathname === HOME_PATH || pathname === `${HOME_PATH}/`) {
    return null;
  }
  return CHAT_PATH.exec(pathname)?.groups?.id;
};

const pathOf = (href: string): string => href.split(QUERY_OR_HASH)[0] ?? href;

export interface ChatStage {
  /** Settings floats over it: shown, but inert and hidden from assistive tech. */
  behind: boolean;
  /** The chat to show; undefined for a new chat. */
  chatId?: string;
}

/**
 * What Home's chat shows on `pathname`, or undefined when it is not on
 * screen. Behind the desktop Settings window: the chat it was opened from
 * (`returnHref`), else a new chat, never an empty page.
 */
export const chatStageOf = (
  pathname: string,
  returnHref: string | null,
  isDesktop: boolean
): ChatStage | undefined => {
  const here = chatOfPath(pathname);
  if (here !== undefined) {
    return here === null ? { behind: false } : { behind: false, chatId: here };
  }
  if (!(isDesktop && isSettingsPath(pathname))) {
    return;
  }
  const back = chatOfPath(pathOf(returnHref ?? ""));
  return back ? { behind: true, chatId: back } : { behind: true };
};

/** The last app page outside Settings: where closing the window returns. */
let lastAppHref: string | null = null;

export const rememberAppHref = (href: string): void => {
  lastAppHref = href;
};

export const appHrefBehindSettings = (): string | null => lastAppHref;
