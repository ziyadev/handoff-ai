// Settings > AI accounts (desktop app): each AI account once, with one
// status. Two places can hold its sign-in: the computer's own login (the
// CLI the agents run, `harnessConnections`) and Handoff's own sign-in for
// the orchestrator (the runtime's gateway, `api.llmGateway.status`). The
// runtime shares them both ways where it can (the computer's Claude, Codex
// and Copilot logins serve the orchestrator; a Claude or Copilot sign-in made
// in Handoff serves agents), so this merges what is left into one state.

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

/** The computer's login, as the agents see it (null: none). */
export interface ComputerSide {
  /** Email or name, when the login says. */
  account?: string;
  /** The login stopped working (expired or erroring). */
  broken: boolean;
}

/** Handoff's sign-in, as the orchestrator sees it (undefined: unknown). */
export interface HandoffSide {
  /** Signed out of the computer's own login here: agents don't use it. */
  computerOff?: boolean;
  /** Signed in with the computer's own login (its CLI), not in Handoff. */
  fromComputer?: boolean;
  kind?: "oauth" | "api_key" | null;
  /** A Google CLI: signed in for the terminal but agents can't use it. */
  problem?: string;
  signedIn: boolean;
}

export type AccountStatus =
  | "signed-in"
  | "agents-only"
  | "handoff-only"
  | "expired"
  | "signed-out";

export interface AccountState {
  /** Who is signed in, when known. */
  account?: string;
  /** The one button: sign in, or sign out. */
  action: "sign-in" | "sign-out";
  /** Handoff can think with it ("Use for Handoff"). */
  handoffReady: boolean;
  label: string;
  /** One line on what is missing, when only one side is signed in. */
  note?: string;
  status: AccountStatus;
  tone: "green" | "amber" | "default";
}

const AGENTS_ONLY_NOTE: Partial<Record<AccountProviderId, string>> = {
  "github-copilot":
    "Your agents use it. Handoff needs its own GitHub sign-in to think with it: press Sign in.",
};

const HANDOFF_ONLY_NOTE: Partial<Record<AccountProviderId, string>> = {
  "openai-codex":
    "Handoff thinks with it. For your agents, sign in to Codex once on this computer (codex login).",
};

/**
 * One status for an account from its two sign-ins. `computer` is null when
 * the computer has no login for it; `handoff` undefined while unknown (the
 * local runtime didn't answer: the computer's side decides).
 */
export const mergeAccountState = (
  providerId: AccountProviderId,
  computer: ComputerSide | null,
  handoff: HandoffSide | undefined
): AccountState => {
  // Signed out here: the computer's login counts as none (not "expired").
  const login = handoff?.computerOff ? null : computer;
  const agents = login !== null && !login.broken;
  const thinks = handoff?.signedIn ?? agents;
  const account = login?.account;
  const who = account ? { account } : {};
  if (agents && thinks) {
    return {
      status: "signed-in",
      label: "Signed in",
      tone: "green",
      action: "sign-out",
      handoffReady: true,
      ...who,
    };
  }
  if (agents) {
    return {
      status: "agents-only",
      label: "Agents only",
      tone: "amber",
      action: "sign-in",
      handoffReady: false,
      note:
        AGENTS_ONLY_NOTE[providerId] ??
        "Your agents use it. Sign in so Handoff can think with it too.",
      ...who,
    };
  }
  if (thinks) {
    return {
      status: "handoff-only",
      label: "Handoff only",
      tone: "amber",
      action: "sign-out",
      handoffReady: true,
      note:
        HANDOFF_ONLY_NOTE[providerId] ??
        "Handoff thinks with it. Your agents can't use it yet.",
    };
  }
  if (login?.broken || handoff?.problem) {
    return {
      status: "expired",
      label: "Needs sign-in",
      tone: "amber",
      action: "sign-in",
      handoffReady: false,
      ...who,
    };
  }
  return {
    status: "signed-out",
    label: "Not signed in",
    tone: "default",
    action: "sign-in",
    handoffReady: false,
  };
};
