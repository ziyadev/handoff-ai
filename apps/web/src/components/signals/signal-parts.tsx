import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  BellRingIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  EyeIcon,
  EyeOffIcon,
  ForwardIcon,
  HandIcon,
  MessagesSquareIcon,
  WebhookIcon,
} from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type {
  Decision,
  Severity,
  SignalSourceKind,
  SignalStatus,
} from "#/lib/signals.ts";
import { severityLabel, sourceLabel, statusLabel } from "#/lib/signals.ts";
import type { RuleAction } from "#/lib/team-types.ts";
import { actionLabel } from "#/lib/team-types.ts";

/** The vendor's brand mark (a webhook glyph for generic webhooks). */
export const SourceGlyph = ({
  kind,
  size = 14,
}: {
  kind: SignalSourceKind;
  size?: number;
}) =>
  kind === "webhook" ? (
    <WebhookIcon
      aria-hidden="true"
      className="text-fg-2"
      strokeWidth={1.8}
      style={{ width: size, height: size }}
    />
  ) : (
    <IntegrationIcon name={kind} size={size} />
  );

/** Neutral tile holding the source's brand mark. */
export const SourceIcon = ({
  kind,
  size = 26,
}: {
  kind: SignalSourceKind;
  size?: number;
}) => (
  <span
    className="bg-surface-2 grid shrink-0 place-items-center rounded-md border"
    style={{ width: size, height: size }}
    title={sourceLabel(kind)}
  >
    <SourceGlyph kind={kind} size={Math.round(size * 0.56)} />
  </span>
);

const severityVariant = {
  critical: "red",
  high: "amber",
  medium: "default",
  low: "ghost",
  info: "ghost",
} as const;

export const SeverityBadge = ({ severity }: { severity: Severity }) => (
  <Badge
    className={cn((severity === "low" || severity === "info") && "px-0")}
    variant={severityVariant[severity]}
  >
    {severity === "critical" || severity === "high" ? (
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
    ) : null}
    {severityLabel[severity]}
  </Badge>
);

const statusIcon: Record<SignalStatus, LucideIcon> = {
  open: CircleDotIcon,
  acknowledged: EyeIcon,
  ignored: EyeOffIcon,
  resolved: CircleCheckIcon,
};

const statusTone: Record<SignalStatus, string> = {
  open: "text-foreground [&>svg]:text-amber",
  acknowledged: "text-fg-2 [&>svg]:text-brand",
  ignored: "text-fg-3 [&>svg]:text-fg-4",
  resolved: "text-fg-2 [&>svg]:text-green",
};

/** Glyph + name of the triage status. */
export const SignalStatusLabel = ({
  status,
  className,
}: {
  className?: string;
  status: SignalStatus;
}) => {
  const Icon = statusIcon[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-sm whitespace-nowrap",
        statusTone[status],
        className
      )}
    >
      <Icon
        aria-hidden="true"
        className="size-3.5 shrink-0"
        strokeWidth={1.8}
      />
      {statusLabel[status]}
    </span>
  );
};

export const actionIcon: Record<RuleAction, LucideIcon> = {
  "open-thread": MessagesSquareIcon,
  "hand-off": ForwardIcon,
  notify: BellRingIcon,
  ignore: EyeOffIcon,
};

/** One line for the routing decision: the action, or why there is none. */
export const decisionSummary = (
  decision: Decision,
  names: { routeTo?: string } = {}
): { icon: LucideIcon; muted: boolean; text: string } => {
  if (decision.kind === "manual") {
    return { icon: HandIcon, muted: true, text: "Triaged by a person" };
  }
  if (decision.kind === "unmatched" || !decision.action) {
    return { icon: CircleDashedIcon, muted: true, text: "No rule matched" };
  }
  const label = actionLabel[decision.action];
  const text =
    decision.action === "hand-off" && names.routeTo
      ? `${label} to ${names.routeTo}`
      : label;
  return { icon: actionIcon[decision.action], muted: false, text };
};

/** The routing decision as a compact icon + text line. */
export const DecisionOutcome = ({
  decision,
  routeTo,
  className,
}: {
  className?: string;
  decision: Decision;
  routeTo?: string;
}) => {
  const { icon: Icon, muted, text } = decisionSummary(decision, { routeTo });
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-sm",
        muted ? "text-fg-3" : "text-foreground",
        className
      )}
    >
      <Icon
        aria-hidden="true"
        className="text-fg-4 size-3.5 shrink-0"
        strokeWidth={1.8}
      />
      <span className="truncate">{text}</span>
    </span>
  );
};
