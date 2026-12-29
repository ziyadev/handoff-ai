/**
 * The web app built into the desktop app (apps/desktop, `VITE_HANDOFF_DESKTOP=1`):
 * coding agents run on the one sign-in per AI account made in Settings > AI
 * accounts (the user's own subscriptions), so there is nothing to connect.
 */
export const IS_DESKTOP = import.meta.env.VITE_HANDOFF_DESKTOP === "1";

/** Where every AI account signs in, once (also each one's Agents page). */
export const SIGN_IN_PLACE = "Settings > AI accounts";

/**
 * Website pages the desktop app never shows (`/` already goes to sign-in or
 * the app). The legal pages stay: sign-up links to them.
 */
export const DESKTOP_HIDDEN_PATHS: ReadonlySet<string> = new Set([
  "/brand",
  "/changelog",
  "/download",
  "/features",
  "/how-it-works",
  "/security",
  "/team",
]);

/**
 * Makes an element the window's title bar in the desktop app: dragging it
 * moves the window and a double click maximizes it (its buttons and links
 * still click). Nothing on the web.
 */
export const titleBarProps: Readonly<Record<string, string>> = IS_DESKTOP
  ? { "data-desktop-titlebar": "", "data-tauri-drag-region": "deep" }
  : {};

/**
 * The desktop app's sign-in (routes/api/desktop/sign-in.ts): signs the window
 * in to this computer's account, or goes to the password form when it can't.
 */
const DESKTOP_SIGN_IN_PATH = "/api/desktop/sign-in";

export const desktopSignInHref = (redirectTo?: string): string =>
  redirectTo
    ? `${DESKTOP_SIGN_IN_PATH}?${new URLSearchParams({ redirect: redirectTo }).toString()}`
    : DESKTOP_SIGN_IN_PATH;

/**
 * How to retry after something didn't load. The desktop app has no reload:
 * everything runs on this computer, so reopening Handoff starts it afresh.
 */
export const RELOAD_TO_RETRY = IS_DESKTOP
  ? "Quit and reopen Handoff to try again."
  : "Reload the page to try again.";

export const CHECK_CONNECTION_AND_RELOAD = IS_DESKTOP
  ? "Quit and reopen Handoff to try again."
  : "Check your connection and reload the page.";
