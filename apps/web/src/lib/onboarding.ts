import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";

// First run of the desktop app (routes/onboarding.tsx). The desktop shell
// opens it in a small window and, once done, the main window
// (`finish_onboarding`, apps/desktop/src-tauri). The app layout sends anyone
// who still needs it there too (routes/_app.tsx), so it works on its own.

export const ONBOARDING_PATH = "/onboarding";

/** `{ needed }`: whether the signed-in person still has to onboard. */
export const onboardingStatusQuery = convexQuery(api.onboarding.status, {});

/** What onboarding saved: the kind of work picked steers Home's ideas. */
export const onboardingSavedQuery = convexQuery(api.onboarding.saved, {});

/** The favourite coding agents onboarding offers. */
export const ONBOARDING_HARNESSES = [
  "claude-code",
  "codex",
  "antigravity",
  "github-copilot",
] as const;
export type OnboardingHarnessId = (typeof ONBOARDING_HARNESSES)[number];

/**
 * What each agent is called here, and the terminal command that signs it in
 * (none: it installs and signs in right here, google-cli-sign-in.tsx).
 */
export const HARNESS_CHOICES: Readonly<
  Record<
    OnboardingHarnessId,
    { label: string; signIn: readonly string[]; vendor: string }
  >
> = {
  "claude-code": {
    label: "Claude Code",
    vendor: "Anthropic",
    signIn: ["claude", "/login"],
  },
  codex: { label: "Codex", vendor: "OpenAI", signIn: ["codex login"] },
  antigravity: {
    label: "Antigravity",
    vendor: "Google",
    signIn: [],
  },
  "github-copilot": {
    label: "GitHub Copilot",
    vendor: "GitHub",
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
