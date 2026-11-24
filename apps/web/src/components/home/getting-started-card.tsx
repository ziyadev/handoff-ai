import { CheckmarkCircle02Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import type { LinkProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import {
  HarnessIcon,
  IntegrationIcon,
} from "#/components/brand-icons/brand-icon.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Progress } from "#/components/ui/progress.tsx";

import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { SetupSteps } from "#/lib/home-cards.ts";

interface StepRowProps {
  action: ReactNode;
  done: boolean;
  hint: string;
  logos?: ReactNode;
  title: string;
}

// DESIGN.md 5.2 round checkbox (read-only: steps complete from data).
const StepCheck = ({ done }: { done: boolean }) => (
  <span
    aria-hidden="true"
    className={cn(
      "grid size-4 shrink-0 place-items-center rounded-full border-[1.5px]",
      done
        ? "border-primary bg-primary text-primary-foreground"
        : "border-border-strong"
    )}
  >
    {done ? (
      <Icon className="size-2.5" icon={Tick02Icon} strokeWidth={3} />
    ) : null}
  </span>
);

const StepRow = ({ action, done, hint, logos, title }: StepRowProps) => (
  <li className="border-divider flex min-h-[52px] items-center gap-2.5 border-t px-3.5 py-2">
    <StepCheck done={done} />
    <span className="flex min-w-0 flex-1 flex-col">
      <span
        className={cn("text-base font-[450]", done && "text-fg-3 line-through")}
      >
        {title}
        <span className="sr-only">{done ? " (done)" : ""}</span>
      </span>
      <span className="text-fg-2 truncate text-sm">{hint}</span>
    </span>
    {logos ? (
      <span aria-hidden="true" className="flex shrink-0 items-center gap-1.5">
        {logos}
      </span>
    ) : null}
    {done ? null : <span className="shrink-0">{action}</span>}
  </li>
);

const LinkAction = ({ label, to }: { label: string; to: LinkProps["to"] }) => (
  <Button asChild size="sm" variant="secondary">
    <Link to={to}>{label}</Link>
  </Button>
);

interface GettingStartedCardProps {
  isPending: boolean;
  onDismiss: () => void;
  steps: SetupSteps;
}

const SKELETON_STEPS = ["harness", "mcp", "autonomy"] as const;

const SetupSkeleton = () => (
  <Card aria-busy="true">
    <CardHeader>
      <CardTitle>Get started</CardTitle>
      <span className="sr-only">Loading setup progress</span>
    </CardHeader>
    <ul className="flex flex-col">
      {SKELETON_STEPS.map((step) => (
        <li
          className="border-divider flex min-h-[52px] items-center gap-2.5 border-t px-3.5 py-2"
          key={step}
        >
          <Skeleton className="size-4 shrink-0 rounded-full" />
          <span className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </span>
        </li>
      ))}
    </ul>
  </Card>
);

const PERCENT = 100;

// DESIGN.md 12: three setup steps with progress; Skip hides it for good.
export const GettingStartedCard = ({
  isPending,
  onDismiss,
  steps,
}: GettingStartedCardProps) => {
  const done = [
    steps.harnessConnected,
    steps.mcpConnected,
    steps.defaultModeSet,
  ];
  const doneCount = done.filter(Boolean).length;

  if (isPending) {
    return <SetupSkeleton />;
  }

  if (doneCount === done.length) {
    return (
      <Alert variant="ok">
        <Icon icon={CheckmarkCircle02Icon} />
        <AlertDescription className="text-foreground">
          You're set up.
        </AlertDescription>
        <AlertAction>
          <Button onClick={onDismiss} size="sm" variant="ghost">
            Dismiss
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Get started</CardTitle>
        <span className="text-fg-3 text-xs tabular-nums">
          {doneCount} of {done.length}
        </span>
        <Progress
          aria-label="Setup progress"
          className="animate-grow-x w-24 origin-left"
          value={(doneCount / done.length) * PERCENT}
        />
        <CardAction>
          <Button onClick={onDismiss} size="sm" variant="ghost">
            Skip
          </Button>
        </CardAction>
      </CardHeader>
      <ul className="flex flex-col">
        <StepRow
          action={<LinkAction label="Connect" to="/settings/harnesses" />}
          done={steps.harnessConnected}
          hint="Claude, Copilot, Cursor or OpenCode runs your worker agents"
          logos={
            <>
              <HarnessIcon harness="claude-code" size={16} />
              <HarnessIcon harness="github-copilot" size={16} />
              <HarnessIcon harness="cursor" size={16} />
              <HarnessIcon harness="opencode" size={16} />
            </>
          }
          title="Connect a harness"
        />
        <StepRow
          action={<LinkAction label="Connect" to="/settings/mcps" />}
          done={steps.mcpConnected}
          hint="Give agents tools like Sentry, PostHog and Linear"
          logos={
            <>
              <IntegrationIcon name="sentry" size={16} />
              <IntegrationIcon name="posthog" size={16} />
              <IntegrationIcon name="linear" size={16} />
            </>
          }
          title="Connect an MCP server"
        />
        <StepRow
          action={
            <Button asChild size="sm" variant="secondary">
              <Link
                hash="autonomy"
                params={{ orchestratorId: "handoff" }}
                to="/orchestrators/$orchestratorId"
              >
                Set up
              </Link>
            </Button>
          }
          done={steps.defaultModeSet}
          hint="Choose what it may do before asking you"
          logos={<OrchestratorAvatar icon="shield" isLead size={18} />}
          title="Set the default permission mode"
        />
      </ul>
    </Card>
  );
};
