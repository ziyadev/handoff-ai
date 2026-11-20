import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  BellOffIcon,
  CircleDashedIcon,
  EyeOffIcon,
  LinkIcon,
  MessageSquarePlusIcon,
} from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type {
  SignalSeverity,
  SignalSource,
  TriageDecision,
  TriageKind,
} from "#/lib/mock-signals.ts";
import { severityLabel, sourceLabel } from "#/lib/mock-signals.ts";

/** Neutral tile holding the integration's real brand mark. */
export const SourceIcon = ({
  source,
  size = 26,
}: {
  size?: number;
  source: SignalSource;
}) => (
  <span
    className="bg-surface-2 grid shrink-0 place-items-center rounded-md border"
    style={{ width: size, height: size }}
  >
    <IntegrationIcon
      label={sourceLabel[source]}
      name={source}
      size={size * 0.56}
    />
  </span>
);

const severityVariant = {
  critical: "red",
  high: "amber",
  medium: "default",
  low: "ghost",
} as const;

export const SeverityBadge = ({ severity }: { severity: SignalSeverity }) => (
  <Badge
    className={cn(severity === "low" && "px-0")}
    variant={severityVariant[severity]}
  >
    {severity === "critical" || severity === "high" ? (
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
    ) : null}
    {severityLabel[severity]}
  </Badge>
);

/** Tiny bar chart of event counts per bucket (decorative; count is in text). */
export const Sparkline = ({
  values,
  className,
}: {
  className?: string;
  values: number[];
}) => {
  const max = Math.max(...values, 1);
  return (
    <span
      aria-hidden="true"
      className={cn("flex h-4 items-end gap-px", className)}
    >
      {values.map((value, index) => (
        <span
          className={cn(
            "w-[3px] rounded-[1px]",
            value === 0 ? "bg-surface-3" : "bg-fg-4"
          )}
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length time buckets
          key={index}
          style={{ height: `${Math.max(12, (value / max) * 100)}%` }}
        />
      ))}
    </span>
  );
};

const decisionIcon: Record<TriageKind, LucideIcon> = {
  opened: MessageSquarePlusIcon,
  attached: LinkIcon,
  ignored: EyeOffIcon,
  pending: CircleDashedIcon,
  "below-threshold": BellOffIcon,
};

const decisionTone: Record<TriageKind, string> = {
  opened: "text-foreground",
  attached: "text-foreground",
  ignored: "text-fg-3",
  pending: "text-amber",
  "below-threshold": "text-fg-3",
};

const decisionText = (decision: TriageDecision) => {
  const { kind, note } = decision;
  if (kind === "opened") {
    return "Opened thread";
  }
  if (kind === "attached") {
    return "Attached to";
  }
  if (kind === "pending") {
    return "Waiting for triage";
  }
  const base = kind === "ignored" ? "Ignored" : "Below threshold";
  return note ? `${base} — ${note}` : base;
};

/** The orchestrator's triage outcome, with a link to the thread when there is one. */
export const TriageOutcome = ({
  decision,
  className,
}: {
  className?: string;
  decision: TriageDecision;
}) => {
  const Icon = decisionIcon[decision.kind];
  const { thread } = decision;
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-sm",
        decisionTone[decision.kind],
        className
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0",
          decision.kind === "pending" ? "animate-pulse" : "text-fg-4"
        )}
        strokeWidth={1.8}
      />
      <span className="truncate">{decisionText(decision)}</span>
      {thread ? (
        <Link
          className="text-brand relative z-10 shrink-0 font-mono text-xs underline-offset-3 hover:underline"
          params={{ threadId: thread.id }}
          title={thread.title}
          to="/threads/$threadId"
        >
          {thread.key}
        </Link>
      ) : null}
    </span>
  );
};
