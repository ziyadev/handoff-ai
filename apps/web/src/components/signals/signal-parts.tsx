import {
  ArrowTurnForwardIcon,
  CheckmarkCircle02Icon,
  CircleDotIcon,
  DashedLineCircleIcon,
  HandIcon,
  MessageMultiple01Icon,
  Notification01Icon,
  ViewIcon,
  ViewOffSlashIcon,
  WebhookIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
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
    <Icon
      aria-hidden="true"
      className="text-fg-2"
      icon={WebhookIcon}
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

const statusIcon: Record<SignalStatus, AppIcon> = {
  open: CircleDotIcon,
  acknowledged: ViewIcon,
  ignored: ViewOffSlashIcon,
  resolved: CheckmarkCircle02Icon,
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
}) => (
  <span
    className={cn(
      "inline-flex items-center gap-1.5 text-sm whitespace-nowrap",
      statusTone[status],
      className
    )}
  >
    <Icon className="size-3.5 shrink-0" icon={statusIcon[status]} />
    {statusLabel[status]}
  </span>
);

export const actionIcon: Record<RuleAction, AppIcon> = {
  "open-thread": MessageMultiple01Icon,
  "hand-off": ArrowTurnForwardIcon,
  notify: Notification01Icon,
  ignore: ViewOffSlashIcon,
};

/** One line for the routing decision: the action, or why there is none. */
export const decisionSummary = (
  decision: Decision,
  names: { routeTo?: string } = {}
): { icon: AppIcon; muted: boolean; text: string } => {
  if (decision.kind === "manual") {
    return { icon: HandIcon, muted: true, text: "Triaged by a person" };
  }
  if (decision.kind === "unmatched" || !decision.action) {
    return { icon: DashedLineCircleIcon, muted: true, text: "No rule matched" };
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
  const { icon, muted, text } = decisionSummary(decision, { routeTo });
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-sm",
        muted ? "text-fg-3" : "text-foreground",
        className
      )}
    >
      <Icon className="text-fg-4 size-3.5 shrink-0" icon={icon} />
      <span className="truncate">{text}</span>
    </span>
  );
};
