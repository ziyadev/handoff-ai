import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  BellRingIcon,
  ClipboardCheckIcon,
  EyeOffIcon,
  ForwardIcon,
  MessageSquarePlusIcon,
  SendIcon,
} from "lucide-react";
import type { Decision, DecisionKind } from "#/lib/mock-orchestrator.ts";

const kindIcon: Record<DecisionKind, LucideIcon> = {
  opened: MessageSquarePlusIcon,
  delegated: SendIcon,
  ignored: EyeOffIcon,
  escalated: BellRingIcon,
  "handed-off": ForwardIcon,
  reported: ClipboardCheckIcon,
};

const kindLabel: Record<DecisionKind, string> = {
  opened: "Opened thread",
  delegated: "Delegated",
  ignored: "Ignored",
  escalated: "Escalated",
  "handed-off": "Handed off",
  reported: "Reported back",
};

const DecisionItem = ({ decision }: { decision: Decision }) => {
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
          <span className="font-medium">{decision.summary}</span>
        </p>
        <p className="text-fg-2 mt-0.5 text-xs leading-normal">
          {decision.detail}
        </p>
        <p className="text-fg-3 mt-1 flex items-center gap-2 text-xs">
          {decision.thread ? (
            <Link
              className="text-fg-2 hover:text-foreground font-mono text-[11px] underline-offset-3 hover:underline"
              params={{ threadId: decision.thread.id }}
              to="/threads/$threadId"
            >
              {decision.thread.key}
            </Link>
          ) : null}
          <span className="tabular-nums">{decision.when}</span>
        </p>
      </div>
    </li>
  );
};

export const DecisionLog = ({ decisions }: { decisions: Decision[] }) => (
  <ol aria-label="Recent decisions" className="flex flex-col">
    {decisions.map((decision) => (
      <DecisionItem decision={decision} key={decision.id} />
    ))}
  </ol>
);
