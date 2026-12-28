import { Tick02Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useConnectGithub } from "#/components/connections/use-connect-github.tsx";
import { useAddFolderDialog } from "#/components/repositories/add-folder-dialog.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#/components/ui/card.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { SetupStatus } from "#/lib/setup.ts";
import { useCan } from "#/lib/workspace.ts";

interface StepRowProps {
  /** The connect button, for people who may connect. */
  action: ReactNode;
  allowed: boolean;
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
    {done ? (
      <Icon className="size-2.5" icon={Tick02Icon} strokeWidth={3} />
    ) : null}
  </span>
);

const StepRow = ({ action, allowed, done, hint, title }: StepRowProps) => (
  <li className="border-divider flex min-h-[56px] items-center gap-2.5 border-t px-3.5 py-2">
    <StepCheck done={done} />
    <span className="flex min-w-0 flex-1 flex-col">
      <span
        className={cn("text-base font-[450]", done && "text-fg-3 line-through")}
      >
        {title}
        <span className="sr-only">{done ? " (done)" : ""}</span>
      </span>
      <span className="text-fg-2 text-sm">
        {done || allowed ? hint : "Ask an admin to connect it."}
      </span>
    </span>
    {done || !allowed ? null : <span className="shrink-0">{action}</span>}
  </li>
);

interface RepoStepProps {
  agentDone: boolean;
  allowed: boolean;
  done: boolean;
}

const GithubStep = ({
  agentDone,
  allowed,
  done,
  installed,
}: RepoStepProps & { installed: boolean }) => {
  const { connect, dialog, pending } = useConnectGithub();
  return (
    <>
      <StepRow
        action={
          <Button
            disabled={pending}
            onClick={connect}
            size="sm"
            variant={agentDone ? "default" : "secondary"}
          >
            {installed ? "Pick repositories" : "Connect"}
          </Button>
        }
        allowed={allowed}
        done={done}
        hint="Agents read your code there and open pull requests"
        title="Connect GitHub"
      />
      {dialog}
    </>
  );
};

/** Desktop app: a project folder on this computer instead of GitHub. */
const FolderStep = ({ agentDone, allowed, done }: RepoStepProps) => {
  const { dialog, open } = useAddFolderDialog();
  return (
    <>
      <StepRow
        action={
          <Button
            onClick={open}
            size="sm"
            variant={agentDone ? "default" : "secondary"}
          >
            Add a folder
          </Button>
        }
        allowed={allowed}
        done={done}
        hint="A project on this computer. Agents work on a copy and hand back a branch"
        title="Add a project folder"
      />
      {dialog}
    </>
  );
};

/**
 * First run: the two connections a thread needs. Reads its progress from the
 * workspace, so it goes away by itself once both are there.
 */
export const GettingStartedCard = ({ setup }: { setup: SetupStatus }) => {
  const canConnectAgent = useCan("harness:manage");
  const canConnectGithub = useCan("integration:manage");
  const agentDone = setup.harness.connected.length > 0;
  const { repoCount } = setup.github;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Two steps to start</CardTitle>
      </CardHeader>
      <ol className="flex flex-col">
        <StepRow
          action={
            <Button asChild size="sm">
              <Link hash="agents" to="/settings/connections">
                {IS_DESKTOP ? "Set up" : "Connect"}
              </Link>
            </Button>
          }
          allowed={canConnectAgent || IS_DESKTOP}
          done={agentDone}
          hint={
            IS_DESKTOP
              ? "Your Claude, ChatGPT, Google or GitHub Copilot account, signed in on this computer"
              : "Your Claude, Cursor or GitHub Copilot account does the work, on your plan"
          }
          title={IS_DESKTOP ? "Sign in to an AI agent" : "Connect an AI agent"}
        />
        {IS_DESKTOP ? (
          <FolderStep
            agentDone={agentDone}
            allowed={canConnectGithub}
            done={repoCount > 0}
          />
        ) : (
          <GithubStep
            agentDone={agentDone}
            allowed={canConnectGithub}
            done={repoCount > 0}
            installed={setup.github.installed}
          />
        )}
      </ol>
    </Card>
  );
};
