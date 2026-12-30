import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AI_ACCOUNTS_PATH } from "#/components/nav-items.ts";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// Something in a conversation went wrong and a person can act on it (a reply
// that couldn't be written, a turn that stopped): the DESIGN.md 5.18 danger
// alert, calm (a tinted note, not a banner), with what happened, why, and
// the way out right on it. Shared by the chat and a task's timeline.

const TURN_FAILURE =
  /^Couldn't reply: (?<why>.+?)\.?\s*Reply here to try again\.$/su;
const AI_ACCOUNTS_WORDS = /AI accounts?/u;

export interface TurnFailure {
  /** The reason in plain words, a sentence ("The AI subscription's…"). */
  reason: string;
  /** Whether signing in again under AI accounts is the fix. */
  signIn: boolean;
  title: string;
}

const sentence = (text: string): string => {
  const trimmed = text.trim();
  const capital = `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`;
  return capital.endsWith(".") ? capital : `${capital}.`;
};

/**
 * "Couldn't reply: <why>. Reply here to try again." (orchestratorWake.ts
 * escalateTurnFailure) as a title and its reason; undefined for any other
 * escalation ("asked Handoff to check with you").
 */
export const turnFailureOf = (text: string): TurnFailure | undefined => {
  const why = TURN_FAILURE.exec(text.trim())?.groups?.why;
  if (!why) {
    return;
  }
  return {
    title: "Couldn't reply",
    reason: sentence(why),
    signIn: AI_ACCOUNTS_WORDS.test(why),
  };
};

interface ErrorNoteProps {
  /** Buttons on the note's right: the way out (Try again, Sign in). */
  actions?: ReactNode;
  /** When it happened (a timeline row's clock). */
  at?: string;
  /** Why, and what happens next, in plain words. */
  children?: ReactNode;
  title: ReactNode;
}

export const ErrorNote = ({ actions, at, children, title }: ErrorNoteProps) => (
  // A row of the history, not a live alarm: screen readers read it in
  // order, without interrupting.
  <Alert
    className="my-1 flex-wrap items-start gap-y-2"
    data-slot="error-note"
    role="note"
    variant="danger"
  >
    <Icon className="mt-0.5" icon={AlertCircleIcon} />
    <div className="flex min-w-[min(100%,220px)] flex-1 flex-col gap-0.5">
      <AlertTitle className="flex items-baseline gap-2">
        <span className="min-w-0">{title}</span>
        {at ? (
          <time className="text-fg-3 text-xs font-normal tabular-nums">
            {at}
          </time>
        ) : null}
      </AlertTitle>
      {children ? (
        <AlertDescription className="[overflow-wrap:anywhere]">
          {children}
        </AlertDescription>
      ) : null}
    </div>
    {actions ? (
      <AlertAction className="gap-1.5 self-center">{actions}</AlertAction>
    ) : null}
  </Alert>
);

/** "Try again", and "Open AI accounts" when signing in again is the fix. */
export const ErrorNoteActions = ({
  onRetry,
  signIn = false,
}: {
  onRetry?: () => void;
  signIn?: boolean;
}) => (
  <>
    {signIn ? (
      <Button asChild size="sm" variant="ghost">
        <Link to={AI_ACCOUNTS_PATH}>Open AI accounts</Link>
      </Button>
    ) : null}
    {onRetry ? (
      <Button onClick={onRetry} size="sm" variant="secondary">
        Try again
      </Button>
    ) : null}
  </>
);
