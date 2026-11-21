import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  BellRingIcon,
  ClipboardCheckIcon,
  EyeOffIcon,
  ForwardIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  MessageSquarePlusIcon,
  NotebookPenIcon,
  SendIcon,
  ShieldQuestionIcon,
} from "lucide-react";
import { Badge } from "#/components/ui/badge.tsx";
import type {
  Decision,
  DecisionKind,
  DecisionOutcome,
} from "#/lib/orchestrator-decisions.ts";
import { formatAgo, formatDateTime } from "#/lib/signals.ts";
import { threadParam } from "#/lib/threads.ts";

const kindIcon: Record<DecisionKind, LucideIcon> = {
  opened: MessageSquarePlusIcon,
  delegated: SendIcon,
  "handed-off": ForwardIcon,
  reported: ClipboardCheckIcon,
  approval: ShieldQuestionIcon,
  pr: GitPullRequestIcon,
  merged: GitMergeIcon,
  escalated: BellRingIcon,
  ignored: EyeOffIcon,
  noted: NotebookPenIcon,
};

const kindLabel: Record<DecisionKind, string> = {
  opened: "Opened thread",
  delegated: "Delegated",
  "handed-off": "Handed off",
  reported: "Reported back",
  approval: "Asked for approval",
  pr: "Opened a pull request",
  merged: "Merged",
  escalated: "Escalated",
  ignored: "Ignored",
  noted: "Noted a decision",
};

const toneVariant = {
  success: "green",
  warning: "amber",
  danger: "red",
  neutral: "default",
} as const satisfies Record<DecisionOutcome["tone"], string>;

const linkClass =
  "text-fg-2 hover:text-foreground font-mono text-[11px] underline-offset-3 hover:underline";

const DecisionLinks = ({ decision }: { decision: Decision }) => {
  if (decision.thread) {
    return (
      <Link
        className={linkClass}
        params={{ threadId: threadParam(decision.thread.key) }}
        title={decision.thread.title}
        to="/threads/$threadId"
      >
        {decision.thread.key}
      </Link>
    );
  }
  if (decision.signalId) {
    return (
      <Link
        className={linkClass}
        search={{ signal: decision.signalId }}
        to="/signals"
      >
        Signal
      </Link>
    );
  }
  return null;
};

const DecisionItem = ({
  decision,
  now,
}: {
  decision: Decision;
  now: number;
}) => {
  const Icon = kindIcon[decision.kind];
  return (
    <li className="[&:not(:last-child)]:before:bg-border relative flex gap-2.5 py-2.5 [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:top-[34px] [&:not(:last-child)]:before:bottom-0 [&:not(:last-child)]:before:left-[11px] [&:not(:last-child)]:before:w-px">
      <span
        className="bg-background text-fg-3 grid size-[22px] shrink-0 place-items-center rounded-full border"
        title={kindLabel[decision.kind]}
      >
        <Icon aria-hidden="true" className="size-3" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="sr-only">{kindLabel[decision.kind]}: </span>
          {decision.prUrl ? (
            <a
              className="font-medium underline-offset-3 hover:underline"
              href={decision.prUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              {decision.summary}
            </a>
          ) : (
            <span className="font-medium">{decision.summary}</span>
          )}
        </p>
        {decision.detail ? (
          <p className="text-fg-2 mt-0.5 text-xs leading-normal break-words">
            {decision.detail}
          </p>
        ) : null}
        <p className="text-fg-3 mt-1 flex flex-wrap items-center gap-2 text-xs">
          <DecisionLinks decision={decision} />
          <time
            className="tabular-nums"
            dateTime={new Date(decision.at).toISOString()}
            title={formatDateTime(decision.at)}
          >
            {formatAgo(decision.at, now)}
          </time>
          {decision.outcome ? (
            <Badge variant={toneVariant[decision.outcome.tone]}>
              {decision.outcome.label}
            </Badge>
          ) : null}
        </p>
      </div>
    </li>
  );
};

export const DecisionLog = ({
  decisions,
  now,
}: {
  decisions: Decision[];
  now: number;
}) => (
  <ol aria-label="Recent decisions" className="flex flex-col">
    {decisions.map((decision) => (
      <DecisionItem decision={decision} key={decision.id} now={now} />
    ))}
  </ol>
);
