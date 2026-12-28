import { Copy01Icon, ReloadIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useEffect, useRef, useState } from "react";
import { HarnessTile } from "#/components/harnesses/harness-badges.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  GOOGLE_CLI_PROVIDER_OF,
  GoogleCliSignIn,
} from "#/components/settings/google-cli-sign-in.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { HarnessWithConnection } from "#/lib/harness-types.ts";
import { useHarnesses, useRefreshHostLogins } from "#/lib/harnesses.ts";
import type { OnboardingHarnessId } from "#/lib/onboarding.ts";
import { HARNESS_CHOICES, ONBOARDING_HARNESSES } from "#/lib/onboarding.ts";

/** What the computer says about one agent's login. */
export type LoginState =
  | { kind: "checking" }
  | { kind: "signed-in"; who: string | null }
  | { kind: "expired" }
  | { kind: "signed-out" };

const loginStateOf = (
  harness: HarnessWithConnection | undefined,
  checked: boolean
): LoginState => {
  const connection = harness?.connection;
  if (connection?.health === "auth-expired") {
    return { kind: "expired" };
  }
  if (connection && harness) {
    const { email, name } = connection.account;
    // Without an email the name may be the "GitHub account" stand-in.
    const named = name === `${harness.vendor} account` ? null : name;
    return { kind: "signed-in", who: email ?? named };
  }
  return checked ? { kind: "signed-out" } : { kind: "checking" };
};

/** The login on this computer for each agent onboarding offers. */
export const useLoginStates = (): {
  recheck: () => Promise<void>;
  rechecking: boolean;
  states: Record<OnboardingHarnessId, LoginState>;
} => {
  const harnesses = useHarnesses();
  const { refresh, refreshing } = useRefreshHostLogins();
  const [checked, setChecked] = useState(false);
  const recheck = useCallback(async () => {
    try {
      await refresh();
    } catch {
      // Inconclusive: show what's known.
    } finally {
      setChecked(true);
    }
  }, [refresh]);
  // Look at the computer's logins as the step opens, and whenever the window
  // comes back (they may have just signed in in a terminal).
  useEffect(() => {
    recheck();
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, [recheck]);
  const states = Object.fromEntries(
    ONBOARDING_HARNESSES.map((id) => [
      id,
      loginStateOf(
        harnesses.find((harness) => harness.id === id),
        checked
      ),
    ])
  ) as Record<OnboardingHarnessId, LoginState>;
  return { recheck, rechecking: refreshing, states };
};

const STATUS_DOT: Record<LoginState["kind"], string> = {
  checking: "bg-fg-4 animate-pulse",
  expired: "bg-amber",
  "signed-in": "bg-green",
  "signed-out": "bg-fg-4",
};

const statusText = (state: LoginState): string => {
  switch (state.kind) {
    case "checking":
      return "Looking for a login…";
    case "expired":
      return "Login expired: sign in again";
    case "signed-in":
      return state.who ? `Signed in as ${state.who}` : "Signed in";
    default:
      return "Not signed in on this computer";
  }
};

const ICONS: Record<OnboardingHarnessId, string> = {
  "claude-code": "claude-code",
  codex: "codex",
  antigravity: "gemini-cli",
  "github-copilot": "copilot",
};

interface ChoiceProps {
  id: OnboardingHarnessId;
  index: number;
  onSelect: (id: OnboardingHarnessId) => void;
  selected: boolean;
  state: LoginState;
}

const HarnessChoice = ({
  id,
  index,
  onSelect,
  selected,
  state,
}: ChoiceProps) => {
  const choice = HARNESS_CHOICES[id];
  const select = useCallback(() => onSelect(id), [id, onSelect]);
  return (
    <button
      aria-pressed={selected}
      className={cn(
        "ob-choice bg-background flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-[border-color,box-shadow,background-color] duration-200",
        selected
          ? "border-brand shadow-[0_0_0_3px_var(--brand-soft)]"
          : "hover:border-border-strong hover:bg-surface-2"
      )}
      data-ob-item=""
      data-selected={selected ? "" : undefined}
      onClick={select}
      style={{ "--ob-i": index + 2 } as React.CSSProperties}
      type="button"
    >
      <HarnessTile icon={ICONS[id]} size={36} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="text-base font-medium">{choice.label}</span>
          <span className="text-fg-3 truncate text-xs">{choice.tool}</span>
        </span>
        <span className="text-fg-2 flex items-center gap-1.5 text-sm">
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              STATUS_DOT[state.kind]
            )}
          />
          <span className="truncate">{statusText(state)}</span>
        </span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "grid size-5 shrink-0 place-items-center rounded-full border transition-colors",
          selected
            ? "bg-primary text-primary-foreground border-transparent"
            : "border-border-strong"
        )}
      >
        {selected ? (
          <Icon className="ob-check size-3" icon={Tick02Icon} strokeWidth={3} />
        ) : null}
      </span>
    </button>
  );
};

const COPIED_MS = 1600;

/** A terminal command with a copy button. */
const Command = ({ command }: { command: string }) => {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      // No clipboard: the command is selectable.
    }
  }, [command]);
  return (
    <span className="bg-sunken flex h-7.5 items-center gap-2 rounded-md border pr-1 pl-2.5">
      <span aria-hidden="true" className="text-fg-4 font-mono text-xs">
        $
      </span>
      <code
        className="min-w-0 flex-1 truncate font-mono text-sm"
        data-selectable=""
      >
        {command}
      </code>
      <Button
        aria-label={copied ? "Copied" : `Copy ${command}`}
        onClick={copy}
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <Icon icon={copied ? Tick02Icon : Copy01Icon} />
      </Button>
    </span>
  );
};

/** How to sign the picked agent in, when it isn't yet. */
const SignInHelp = ({
  id,
  onRecheck,
  rechecking,
}: {
  id: OnboardingHarnessId;
  onRecheck: () => void;
  rechecking: boolean;
}) => {
  const { short: label, signIn } = HARNESS_CHOICES[id];
  // It opens under the cards: bring it into view.
  const reveal = useCallback((node: HTMLDivElement | null) => {
    node?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);
  const googleCli = GOOGLE_CLI_PROVIDER_OF[id];
  if (googleCli) {
    // Google's CLIs install and sign in right here, like in Settings.
    return (
      <div className="ob-reveal bg-card rounded-xl border p-3" ref={reveal}>
        <p className="mb-1 text-sm font-medium">Sign in to {label} once</p>
        <GoogleCliSignIn id={googleCli} onChange={onRecheck} />
      </div>
    );
  }
  const [first, ...then] = signIn;
  return (
    <div className="ob-reveal bg-card rounded-xl border p-3" ref={reveal}>
      <p className="text-sm font-medium">Sign in to {label} once</p>
      <p className="text-fg-2 mt-0.5 text-sm">
        Open a terminal and run this, then come back:
      </p>
      <div className="mt-2 flex flex-col gap-1.5">
        {first ? <Command command={first} /> : null}
        {then.map((step) => (
          <p className="text-fg-2 text-sm" key={step}>
            then type <code className="font-mono text-xs">{step}</code>
          </p>
        ))}
      </div>
      <Button
        className="mt-2.5"
        disabled={rechecking}
        onClick={onRecheck}
        size="sm"
        type="button"
        variant="secondary"
      >
        {rechecking ? <Spinner /> : <Icon icon={ReloadIcon} />}
        {rechecking ? "Checking…" : "Re-check"}
      </Button>
    </div>
  );
};

interface HarnessStepProps {
  onRecheck: () => void;
  onSelect: (id: OnboardingHarnessId) => void;
  rechecking: boolean;
  selected: OnboardingHarnessId | null;
  states: Record<OnboardingHarnessId, LoginState>;
}

/** "Pick your favorite agent": the cards and how to sign one in. */
export const HarnessStepBody = ({
  onRecheck,
  onSelect,
  rechecking,
  selected,
  states,
}: HarnessStepProps) => {
  const needsSignIn =
    selected !== null &&
    (states[selected].kind === "signed-out" ||
      states[selected].kind === "expired");
  return (
    <div className="flex flex-col gap-2">
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="sr-only">Your AI account</legend>
        {ONBOARDING_HARNESSES.map((id, index) => (
          <HarnessChoice
            id={id}
            index={index}
            key={id}
            onSelect={onSelect}
            selected={selected === id}
            state={states[id]}
          />
        ))}
      </fieldset>
      {needsSignIn && selected ? (
        <SignInHelp
          id={selected}
          key={selected}
          onRecheck={onRecheck}
          rechecking={rechecking}
        />
      ) : null}
    </div>
  );
};
