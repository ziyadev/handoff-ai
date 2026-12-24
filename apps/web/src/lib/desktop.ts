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
