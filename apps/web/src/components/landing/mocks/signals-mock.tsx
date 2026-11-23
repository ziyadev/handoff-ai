import { ArrowDown02Icon, ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { SIGNAL_CARD } from "#/components/landing/mocks/fixtures.ts";
import { EYEBROW } from "#/components/landing/section.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  CARD_CLASS,
  ThreadCardBody,
} from "#/components/threads/board/thread-card.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// Signals at rest: three incoming alerts, the routing rules that match
// them, and the thread one of them opened. Three columns on wide screens
// with arrows in the gaps; one column with down arrows below 1100px.

const PANEL = "bg-card overflow-hidden rounded-xl border";
const ROW =
  "border-divider flex min-h-[38px] items-center gap-2.5 border-t px-3.5 py-1.5 text-sm first:border-t-0";

type Severity = "critical" | "high" | "info";

const SEVERITY: Record<
  Severity,
  { label: string; variant: "red" | "amber" | "default" }
> = {
  critical: { label: "Critical", variant: "red" },
  high: { label: "High", variant: "amber" },
  info: { label: "Info", variant: "default" },
};

interface Incoming {
  ago: string;
  severity: Severity;
  source: "sentry" | "vercel" | "posthog";
  title: string;
}

const INCOMING: Incoming[] = [
  {
    source: "sentry",
    title: "TypeError in checkout total",
    severity: "critical",
    ago: "2m",
  },
  {
    source: "vercel",
    title: "Deploy failed: acme-web",
    severity: "high",
    ago: "9m",
  },
  {
    source: "posthog",
    title: "Pageview spike on /pricing",
    severity: "info",
    ago: "14m",
  },
];

interface Rule {
  action: ReactNode;
  conditions: [string, string];
  muted?: boolean;
}

const RULES: Rule[] = [
  {
    conditions: ["Sentry", "Critical"],
    action: (
      <>
        <OrchestratorAvatar icon="database" size={16} />
        Hand off to Platform
      </>
    ),
  },
  { conditions: ["Vercel", "Deploy failed"], action: "Open a thread" },
  { conditions: ["PostHog", "Info"], action: "Ignore", muted: true },
];

const Column = ({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) => (
  <div className="flex min-w-0 flex-col">
    <p className={cn(EYEBROW, "mb-2")}>{title}</p>
    {children}
  </div>
);

const Arrow = ({ position }: { position: "first" | "second" }) => (
  <>
    <Icon
      className={cn(
        "text-fg-4 max-wide:hidden absolute top-[97px] size-4 -translate-x-1/2",
        position === "first"
          ? "left-[calc((100%_-_112px)/3_+_40px)]"
          : "left-[calc((100%_-_112px)*2/3_+_72px)]"
      )}
      icon={ArrowRight02Icon}
    />
    <Icon
      className="text-fg-4 wide:hidden mx-auto size-4"
      icon={ArrowDown02Icon}
    />
  </>
);

export const SignalsFlowMock = () => (
  <div className="wide:grid-cols-3 wide:gap-8 max-nav:p-4 relative grid items-start gap-4 p-6">
    <Column title="Incoming">
      <div className={PANEL}>
        {INCOMING.map((item) => (
          <div className={ROW} key={item.source}>
            <IntegrationIcon name={item.source} />
            <span className="max-wide:line-clamp-2 max-wide:whitespace-normal min-w-0 flex-1 truncate">
              {item.title}
            </span>
            <Badge variant={SEVERITY[item.severity].variant}>
              {SEVERITY[item.severity].label}
            </Badge>
            <span className="text-fg-3 w-6 shrink-0 text-right text-xs tabular-nums">
              {item.ago}
            </span>
          </div>
        ))}
      </div>
    </Column>
    <Arrow position="first" />
    <Column title="Rules">
      <div className={PANEL}>
        {RULES.map((rule) => (
          <div
            className={cn(ROW, "flex-wrap gap-y-1")}
            key={rule.conditions.join(" ")}
          >
            <span className="flex shrink-0 items-center gap-1">
              <Badge>{rule.conditions[0]}</Badge>
              <Badge>{rule.conditions[1]}</Badge>
            </span>
            <span
              className={cn(
                "flex shrink-0 items-center gap-1.5 font-medium whitespace-nowrap max-sm:basis-full",
                rule.muted && "text-fg-3"
              )}
            >
              <Icon
                className="text-fg-4 mr-1 size-3 shrink-0"
                icon={ArrowRight02Icon}
              />
              {rule.action}
            </span>
          </div>
        ))}
      </div>
    </Column>
    <Arrow position="second" />
    <Column title="Result">
      <div className={cn(CARD_CLASS, "max-w-[340px]")}>
        <ThreadCardBody card={SIGNAL_CARD} />
      </div>
      <p className="text-fg-3 mt-2 text-xs">
        Opened 2m ago by Platform from the Sentry signal.
      </p>
    </Column>
  </div>
);
