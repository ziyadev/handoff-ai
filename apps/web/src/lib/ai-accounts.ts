// Settings > AI accounts (desktop app): each AI account once, with one
// status. There is one sign-in per account, made here with pi-ai's own OAuth
// and kept by the local runtime (`api.llmGateway.status`); the orchestrator
// and the agents both run on it, so "signed in" means the same everywhere.
// Google's accounts sign in through Google's own CLI (the only sign-in Google
// allows), started from the same page.

export type AccountProviderId =
  | "anthropic"
  | "openai-codex"
  | "github-copilot"
  | "google-antigravity"
  | "google-gemini-cli";

export interface AiAccount {
  /** The agents' harness on the same login. */
  harnessId: string;
  /** What the account is, in plain words. */
  hint: string;
  name: string;
  /** The runtime gateway's provider (the orchestrator's sign-in). */
  providerId: AccountProviderId;
}

/** The accounts, in the order people look for them. */
export const AI_ACCOUNTS: readonly AiAccount[] = [
  {
    providerId: "anthropic",
    harnessId: "claude-code",
    name: "Claude",
    hint: "Claude Pro or Max",
  },
  {
    providerId: "openai-codex",
    harnessId: "codex",
    name: "ChatGPT",
    hint: "ChatGPT Plus or Pro, through Codex",
  },
  {
    providerId: "github-copilot",
    harnessId: "github-copilot",
    name: "GitHub Copilot",
    hint: "Any GitHub Copilot plan",
  },
  {
    providerId: "google-antigravity",
    harnessId: "antigravity",
    name: "Google AI Pro / Ultra",
    hint: "Through Google's Antigravity CLI",
  },
  {
    providerId: "google-gemini-cli",
    harnessId: "gemini-cli",
    name: "Gemini CLI",
    hint: "A Google sign-in or a Gemini API key",
  },
];

/** The harnesses Settings > AI accounts covers (not listed again elsewhere). */
export const ACCOUNT_HARNESS_IDS: ReadonlySet<string> = new Set(
  AI_ACCOUNTS.map((account) => account.harnessId)
);

/** The one sign-in, as the local runtime reports it. */
export interface SignInSide {
  /** Signed in once, but it expired and can't be renewed. */
  expired?: boolean;
  kind?: "oauth" | "api_key" | null;
  /** A Google CLI: signed in for the terminal but agents can't use it. */
  problem?: string;
  signedIn: boolean;
}

export type AccountStatus = "signed-in" | "expired" | "signed-out" | "checking";

export interface AccountState {
  /** Who is signed in, when known. */
  account?: string;
  /** The one button: sign in (again), or sign out. */
  action: "sign-in" | "sign-out";
  /** What the button says. */
  actionLabel: "Sign in" | "Sign in again" | "Sign out";
  /** Handoff can think with it ("Use for Handoff"). */
  handoffReady: boolean;
  label: string;
  status: AccountStatus;
  tone: "green" | "amber" | "default";
}

/**
 * One status for an account from its one sign-in (`signIn` undefined while
 * the local runtime hasn't answered). `account` is who it belongs to, when
 * known.
 */
export const accountState = (
  signIn: SignInSide | undefined,
  account?: string
): AccountState => {
  const who = account ? { account } : {};
  if (!signIn) {
    return {
      status: "checking",
      label: "Checking…",
      tone: "default",
      action: "sign-in",
      actionLabel: "Sign in",
      handoffReady: false,
    };
  }
  if (signIn.signedIn) {
    return {
      status: "signed-in",
      label: "Signed in",
      tone: "green",
      action: "sign-out",
      actionLabel: "Sign out",
      handoffReady: true,
      ...who,
    };
  }
  if (signIn.expired || signIn.problem) {
    return {
      status: "expired",
      label: "Needs sign-in",
      tone: "amber",
      action: "sign-in",
      actionLabel: "Sign in again",
      handoffReady: false,
    };
  }
  return {
    status: "signed-out",
    label: "Not signed in",
    tone: "default",
    action: "sign-in",
    actionLabel: "Sign in",
    handoffReady: false,
  };
};
