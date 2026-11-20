import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CheckIcon, CircleCheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { AppPath } from "#/components/nav-items.ts";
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
import { Progress } from "#/components/ui/progress.tsx";

export interface SetupSteps {
  harnessConnected: boolean;
  hasTeammate: boolean;
  hasThread: boolean;
}

interface StepRowProps {
  action: ReactNode;
  done: boolean;
  hint: string;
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
    {done ? <CheckIcon className="size-2.5" strokeWidth={3} /> : null}
  </span>
);

const StepRow = ({ action, done, hint, title }: StepRowProps) => (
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
    {done ? null : <span className="shrink-0">{action}</span>}
  </li>
);

const LinkAction = ({ label, to }: { label: string; to: AppPath }) => (
  <Button asChild size="sm" variant="secondary">
    <Link to={to}>{label}</Link>
  </Button>
);

interface GettingStartedCardProps {
  onCompose: () => void;
  onDismiss: () => void;
  steps: SetupSteps;
}

const PERCENT = 100;

// DESIGN.md 12: three setup steps with progress; Skip hides it for good.
export const GettingStartedCard = ({
  onCompose,
  onDismiss,
  steps,
}: GettingStartedCardProps) => {
  const done = [steps.harnessConnected, steps.hasThread, steps.hasTeammate];
  const doneCount = done.filter(Boolean).length;

  if (doneCount === done.length) {
    return (
      <Alert variant="ok">
        <CircleCheckIcon />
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
          action={<LinkAction label="Connect" to="/harnesses" />}
          done={steps.harnessConnected}
          hint="Claude Code, Codex, Cursor…"
          title="Connect a harness"
        />
        <StepRow
          action={
            <Button onClick={onCompose} size="sm" variant="ghost">
              Write it above
            </Button>
          }
          done={steps.hasThread}
          hint="Describe it above and press ↵"
          title="Hand off your first thread"
        />
        <StepRow
          action={<LinkAction label="Invite" to="/settings/members" />}
          done={steps.hasTeammate}
          hint="Reviews go faster with two"
          title="Invite a teammate"
        />
      </ul>
    </Card>
  );
};
