import { api } from "@handoff/backend/convex/_generated/api";
import {
  AlertCircleIcon,
  ArrowRight01Icon,
  HammerIcon,
  InformationCircleIcon,
  ReloadIcon,
  SquareLock01Icon,
  StopIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useAction } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { SheetSection, Spinner } from "#/components/harnesses/harness-ui.tsx";
import { SetupStatusBadge } from "#/components/repositories/repo-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { PrepRun, RepoSetup, Repository } from "#/lib/repositories.ts";
import {
  errorMessage,
  formatAgo,
  formatBytes,
  formatDuration,
  prepHistoryQuery,
  prepStepLabel,
  prepSteps,
  shortSha,
} from "#/lib/repositories.ts";

const runDot: Record<PrepRun["status"], string> = {
  ready: "bg-green",
  building: "bg-amber",
  failed: "bg-red",
  cancelled: "bg-fg-4",
};

const runLabel: Record<PrepRun["status"], string> = {
  ready: "Ready",
  building: "Building",
  failed: "Failed",
  cancelled: "Cancelled",
};

const stateSummary: Record<RepoSetup["state"], string> = {
  "needs-setup":
    "No sandbox yet. Preparing clones the repository, runs the install command with its secrets and saves a snapshot agent runs start from.",
  building: "Preparing the sandbox from the saved setup.",
  ready: "Agent runs start from this snapshot.",
  outdated:
    "The setup changed since this snapshot was built. Rebuild so agent runs use it.",
  failed: "The last build failed.",
};

const CommitLink = ({ repo, sha }: { repo: Repository; sha: string }) => (
  <a
    className="text-primary font-mono text-xs underline-offset-3 hover:underline"
    href={`${repo.htmlUrl}/commit/${sha}`}
    rel="noopener noreferrer"
    target="_blank"
  >
    {shortSha(sha)}
  </a>
);

/** Starting → Cloning → Installing → Snapshotting, current step highlighted. */
const PrepStepper = ({ setup }: { setup: RepoSetup }) => {
  const current = setup.step ? prepSteps.indexOf(setup.step) : 0;
  return (
    <ol
      aria-label="Build progress"
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs"
    >
      {prepSteps.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li
            aria-current={active ? "step" : undefined}
            className={cn(
              "flex items-center gap-1.5",
              active ? "text-foreground font-medium" : "text-fg-3"
            )}
            key={step}
          >
            {index > 0 ? (
              <span aria-hidden="true" className="bg-border h-px w-3" />
            ) : null}
            {done ? (
              <Icon className="text-green size-3" icon={Tick02Icon} />
            ) : null}
            {active ? <Spinner className="size-3 border-[1.5px]" /> : null}
            {prepStepLabel[step]}
          </li>
        );
      })}
    </ol>
  );
};

const SnapshotDetails = ({
  repo,
  setup,
}: {
  repo: Repository;
  setup: RepoSetup;
}) => {
  const { snapshot } = setup;
  if (!snapshot) {
    return null;
  }
  const title = setup.state === "failed" ? "Last good build" : "Snapshot";
  return (
    <div className="border-divider mt-3 border-t pt-3">
      <p className="text-fg-3 mb-1 text-xs font-medium">{title}</p>
      <dl className="grid grid-cols-[112px_1fr] gap-y-1 text-sm">
        <dt className="text-fg-2">Commit</dt>
        <dd>
          <CommitLink repo={repo} sha={snapshot.commitSha} />
        </dd>
        <dt className="text-fg-2">Size</dt>
        <dd className="tabular-nums">{formatBytes(snapshot.sizeBytes)}</dd>
        <dt className="text-fg-2">Built</dt>
        <dd>{formatAgo(snapshot.readyAt)}</dd>
      </dl>
    </div>
  );
};

const PrepAction = ({
  repo,
  runtimeConfigured,
}: {
  repo: Repository;
  runtimeConfigured: boolean;
}) => {
  const prepare = useAction(api.repoPrep.prepare);
  const cancel = useAction(api.repoPrep.cancel);
  const [pending, setPending] = useState(false);
  const { state } = repo.setup;
  const building = state === "building";

  const run = useCallback(async () => {
    setPending(true);
    try {
      if (building) {
        await cancel({ repositoryId: repo._id });
        toast.success("Build cancelled");
      } else {
        await prepare({ repositoryId: repo._id });
        toast.success(`Preparing ${repo.fullName}`);
      }
    } catch (error) {
      toast.error(
        errorMessage(
          error,
          building
            ? "Couldn't cancel the build. Try again."
            : "Couldn't start the build. Try again."
        )
      );
    } finally {
      setPending(false);
    }
  }, [building, cancel, prepare, repo._id, repo.fullName]);

  if (building) {
    return (
      <Button disabled={pending} onClick={run} size="sm" variant="secondary">
        {pending ? <Spinner /> : <Icon icon={StopIcon} />}
        Cancel
      </Button>
    );
  }
  const label = state === "needs-setup" ? "Prepare sandbox" : "Rebuild";
  let icon = <Icon icon={ReloadIcon} />;
  if (state === "needs-setup") {
    icon = <Icon icon={HammerIcon} />;
  }
  if (pending) {
    icon = <Spinner />;
  }
  return (
    <Button
      disabled={pending || !runtimeConfigured}
      onClick={run}
      size="sm"
      variant={state === "ready" ? "secondary" : "default"}
    >
      {icon}
      {label}
    </Button>
  );
};

const RunRow = ({ repo, run }: { repo: Repository; run: PrepRun }) => (
  <li className="border-divider flex min-h-8 items-center gap-2.5 border-t px-3 py-1.5 text-xs first:border-t-0">
    <span
      aria-hidden="true"
      className={cn("size-1.5 shrink-0 rounded-full", runDot[run.status])}
    />
    <span className="w-[68px] shrink-0 font-medium">
      {runLabel[run.status]}
    </span>
    <span className="text-fg-3 min-w-0 flex-1 truncate">
      {formatAgo(run.startedAt)}
    </span>
    {run.durationMs === null ? null : (
      <span className="text-fg-3 tabular-nums">
        {formatDuration(run.durationMs)}
      </span>
    )}
    <span className="w-[56px] shrink-0 text-right">
      {run.commitSha ? <CommitLink repo={repo} sha={run.commitSha} /> : null}
    </span>
  </li>
);

const BuildLog = ({ run }: { run: PrepRun }) => {
  const [open, setOpen] = useState(run.status === "failed");
  if (!(run.logTail || run.error)) {
    return null;
  }
  return (
    <Collapsible className="mt-3" onOpenChange={setOpen} open={open}>
      <CollapsibleTrigger className="text-fg-2 hover:text-foreground flex items-center gap-1 rounded-sm text-sm font-medium outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
        <Icon
          className={cn(
            "size-3.5 transition-transform",
            open ? "rotate-90" : null
          )}
          icon={ArrowRight01Icon}
        />
        Build log
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 flex flex-col gap-2">
        {run.error ? (
          <p className="text-red flex items-start gap-1 text-xs">
            <Icon className="mt-px size-3 shrink-0" icon={AlertCircleIcon} />
            {run.error}
          </p>
        ) : null}
        {run.logTail ? (
          <pre className="bg-sunken max-h-64 overflow-auto rounded-lg border p-3 font-mono text-xs leading-[1.5] whitespace-pre-wrap">
            {run.logTail}
          </pre>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
};

const History = ({ repo }: { repo: Repository }) => {
  const { data: runs } = useQuery(prepHistoryQuery(repo._id));
  if (runs === undefined) {
    return (
      <div className="mt-3 flex flex-col gap-1.5">
        <Skeleton className="rounded-pill h-3.5 w-24" />
        <Skeleton className="h-8 w-full rounded-xl" />
      </div>
    );
  }
  const [latest] = runs;
  if (!latest) {
    return null;
  }
  return (
    <>
      <BuildLog key={latest.prepId} run={latest} />
      <div className="mt-3">
        <p className="text-fg-3 mb-1.5 text-xs font-medium">Recent builds</p>
        <ul className="overflow-hidden rounded-xl border">
          {runs.map((run) => (
            <RunRow key={run.prepId} repo={repo} run={run} />
          ))}
        </ul>
      </div>
    </>
  );
};

/** Prepared sandbox: status, live build progress, snapshot and history. */
export const RepoSandbox = ({
  repo,
  canManage,
  runtimeConfigured,
  hasUnsavedChanges,
}: {
  canManage: boolean;
  hasUnsavedChanges: boolean;
  repo: Repository;
  runtimeConfigured: boolean;
}) => {
  const { setup } = repo;
  const building = setup.state === "building";
  return (
    <SheetSection title="Sandbox">
      <div className="bg-card rounded-xl border px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <SetupStatusBadge setup={setup} />
          {building && setup.startedAt ? (
            <span className="text-fg-3 text-xs">
              Started {formatAgo(setup.startedAt)}
            </span>
          ) : null}
          {canManage ? (
            <span className="ml-auto">
              <PrepAction repo={repo} runtimeConfigured={runtimeConfigured} />
            </span>
          ) : null}
        </div>
        <p className="text-fg-2 mt-2 text-sm">{stateSummary[setup.state]}</p>
        {building ? (
          <div className="mt-2.5">
            <PrepStepper setup={setup} />
          </div>
        ) : null}
        {setup.state === "failed" && setup.error ? (
          <p className="text-red mt-2 flex items-start gap-1 text-xs">
            <Icon className="mt-px size-3 shrink-0" icon={AlertCircleIcon} />
            {setup.error}
          </p>
        ) : null}
        {canManage && !runtimeConfigured ? (
          <p className="text-fg-3 mt-2 flex items-center gap-1.5 text-xs">
            <Icon className="size-3" icon={SquareLock01Icon} />
            The sandbox runtime isn't configured on this deployment.
          </p>
        ) : null}
        {canManage && hasUnsavedChanges && !building ? (
          <p className="text-fg-3 mt-2 flex items-center gap-1.5 text-xs">
            <Icon className="size-3" icon={InformationCircleIcon} />
            Builds use the saved setup. Save your changes first.
          </p>
        ) : null}
        <SnapshotDetails repo={repo} setup={setup} />
      </div>
      <History repo={repo} />
    </SheetSection>
  );
};
