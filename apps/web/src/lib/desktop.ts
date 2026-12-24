/**
 * The web app built into the desktop app (apps/desktop, `VITE_HANDOFF_DESKTOP=1`):
 * coding agents run on the Claude Code, Codex and GitHub Copilot logins
 * already on the user's computer, so there is nothing to connect in Handoff.
 */
export const IS_DESKTOP = import.meta.env.VITE_HANDOFF_DESKTOP === "1";

/** The terminal command that signs a harness in on this computer. */
export const HOST_SIGN_IN_COMMANDS: Readonly<Record<string, string>> = {
  "claude-code": "claude",
  codex: "codex login",
  "github-copilot": "gh auth login",
};

/** One line on how to sign the coding agents in on this computer. */
export const HOST_SIGN_IN_HINT =
  "Sign in once in a terminal on this computer: `claude`, `codex login` or `gh auth login`.";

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
