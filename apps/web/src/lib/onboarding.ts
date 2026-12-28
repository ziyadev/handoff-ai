import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";

// First run of the desktop app (routes/onboarding.tsx). The desktop shell
// opens it in a small window and, once done, the main window
// (`finish_onboarding`, apps/desktop/src-tauri). The app layout sends anyone
// who still needs it there too (routes/_app.tsx), so it works on its own.

export const ONBOARDING_PATH = "/onboarding";

/** `{ needed }`: whether the signed-in person still has to onboard. */
export const onboardingStatusQuery = convexQuery(api.onboarding.status, {});

/** What onboarding saved: the kind of work picked steers Home's ideas. */
export const onboardingSavedQuery = convexQuery(api.onboarding.saved, {});

/** The kinds of work picked in onboarding, first pick first. */
export const savedWorks = (
  saved:
    | { moreWork?: TeamTemplateId[]; work?: TeamTemplateId }
    | null
    | undefined
): TeamTemplateId[] =>
  saved?.work ? [saved.work, ...(saved.moreWork ?? [])] : [];

/** The favourite coding agents onboarding offers. */
export const ONBOARDING_HARNESSES = [
  "claude-code",
  "codex",
  "antigravity",
  "github-copilot",
] as const;
export type OnboardingHarnessId = (typeof ONBOARDING_HARNESSES)[number];

/**
 * What each agent is called here, in plain words: `label` is the account a
 * person knows ("Your Claude account", "ChatGPT"), `short` goes on buttons
 * ("Use Claude"), `tool` is the technical name for a secondary line only
 * ("Claude Code by Anthropic"). `signIn`: the terminal command that signs
 * it in (none: it installs and signs in right here, google-cli-sign-in.tsx).
 */
export const HARNESS_CHOICES: Readonly<
  Record<
    OnboardingHarnessId,
    {
      label: string;
      short: string;
      signIn: readonly string[];
      tool: string;
    }
  >
> = {
  "claude-code": {
    label: "Your Claude account",
    short: "Claude",
    tool: "Claude Code by Anthropic",
    signIn: ["claude", "/login"],
  },
  codex: {
    label: "ChatGPT",
    short: "ChatGPT",
    tool: "Codex by OpenAI",
    signIn: ["codex login"],
  },
  antigravity: {
    label: "Google",
    short: "Google",
    tool: "Gemini, through Antigravity",
    signIn: [],
  },
  "github-copilot": {
    label: "GitHub Copilot",
    short: "GitHub Copilot",
    tool: "Copilot by GitHub",
    signIn: ["gh auth login"],
  },
};

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  metadata?: { currentWindow?: { label?: string } };
}

/** The shell's onboarding window (apps/desktop/src-tauri/src/startup.rs). */
const ONBOARDING_WINDOW = "onboarding";

const tauri = (): TauriInternals | undefined =>
  (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;

/**
 * Tells the desktop shell the onboarding page has painted, so its window
 * replaces the splash right away (`onboarding_window_ready`). Without a shell,
 * or outside the onboarding window, nothing happens.
 */
export const announceOnboardingWindow = (): void => {
  const shell = tauri();
  if (shell?.metadata?.currentWindow?.label !== ONBOARDING_WINDOW) {
    return;
  }
  shell.invoke("onboarding_window_ready").catch(() => undefined);
};

/**
 * Hands over to the main window: the desktop shell closes the onboarding
 * window and opens the app (`finish_onboarding`). False when there is no
 * shell (a browser, or a shell without the command): go to Home instead.
 */
export const finishOnboardingWindow = async (): Promise<boolean> => {
  const shell = tauri();
  if (!shell) {
    return false;
  }
  try {
    await shell.invoke("finish_onboarding");
    return true;
  } catch {
    return false;
  }
};
