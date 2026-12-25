/**
 * The web app built into the desktop app (apps/desktop, `VITE_HANDOFF_DESKTOP=1`):
 * coding agents run on the Claude Code, Codex, GitHub Copilot and Google logins
 * already on the user's computer, so there is nothing to connect in Handoff.
 */
export const IS_DESKTOP = import.meta.env.VITE_HANDOFF_DESKTOP === "1";

/**
 * The terminal command that signs a harness in on this computer. Google's
 * CLIs aren't here: they install and sign in in the app
 * (GOOGLE_SIGN_IN_PLACE).
 */
export const HOST_SIGN_IN_COMMANDS: Readonly<Record<string, string>> = {
  "claude-code": "claude",
  codex: "codex login",
  "github-copilot": "gh auth login",
};

/** Where Google's CLIs install and sign in (also each one's Agents page). */
export const GOOGLE_SIGN_IN_PLACE = "Settings > AI subscription > Google";

/** One line on how to sign the coding agents in on this computer. */
export const HOST_SIGN_IN_HINT = `Sign in once in a terminal on this computer: \`claude\`, \`codex login\` or \`gh auth login\`. Google's CLIs sign in from ${GOOGLE_SIGN_IN_PLACE}.`;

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
