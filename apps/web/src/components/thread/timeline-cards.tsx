import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowRightIcon,
  CheckIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  FileDiffIcon,
  FileSearchIcon,
  GitBranchIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useCallback } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { notBuiltYet } from "#/components/nav-items.ts";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  AgentStateChip,
  formatUsd,
  MessageBody,
} from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { orchestratorById } from "#/lib/mock-orchestrators.ts";
import type {
  AgentParticipant,
  ApprovalActivity,
  ApprovalState,
  ChecksState,
  FindingSeverity,
  HandoffActivity,
  Participant,
  PullRequestActivity,
  ReportActivity,
  SignalActivity,
} from "#/lib/mock-thread.ts";

const SignalStat = ({
  label,
  value,
  mono = false,
}: {
  label: string;
  mono?: boolean;
  value: string;
}) => (
  <div className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
    <dt className="text-fg-3 text-xs">{label}</dt>
    <dd
      className={cn(
        "truncate text-sm font-medium tabular-nums",
        mono && "font-mono text-xs font-normal"
      )}
    >
      {value}
    </dd>
  </div>
);

/** The alert, check or advisory that opened the thread. */
export const SignalCard = ({ signal }: { signal: SignalActivity }) => (
  <article
    aria-label={`${signal.label} ${signal.issueKey}`}
    className="bg-card overflow-hidden rounded-xl border"
  >
    <header className="flex flex-wrap items-center gap-2 px-3.5 pt-3 pb-2">
      <IntegrationIcon name={signal.source} size={14} />
      <span className="text-sm font-semibold">{signal.label}</span>
      <span className="text-fg-3 font-mono text-[11px]">{signal.issueKey}</span>
      <Badge className="ml-auto" variant="red">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
        {signal.environment}
      </Badge>
    </header>
    <div className="px-3.5 pb-3">
      <p className="text-base leading-[1.45] font-[450] [overflow-wrap:anywhere]">
        {signal.title}
      </p>
      <p className="text-fg-3 mt-1 font-mono text-[11px] [overflow-wrap:anywhere]">
        {signal.context}
      </p>
    </div>
    <dl className="bg-border grid grid-cols-2 gap-px border-t sm:grid-cols-4">
      {signal.stats.map((stat) => (
        <div className="bg-card" key={stat.label}>
          <SignalStat label={stat.label} mono={stat.mono} value={stat.value} />
        </div>
      ))}
    </dl>
  </article>
);

const resolvedCopy: Record<
  Exclude<ApprovalState, "pending">,
  { label: string; variant: "green" | "red" }
> = {
  approved: { label: "Approved", variant: "green" },
  denied: { label: "Denied", variant: "red" },
};

interface ApprovalCardProps {
  approval: ApprovalActivity;
  author: Participant | undefined;
  onResolve: (id: string, state: Exclude<ApprovalState, "pending">) => void;
  resolver: Participant | undefined;
}

/** An agent asks a human to approve a step before it continues. */
export const ApprovalCard = ({
  approval,
  author,
  resolver,
  onResolve,
}: ApprovalCardProps) => {
  const approve = useCallback(
    () => onResolve(approval.id, "approved"),
    [approval.id, onResolve]
  );
  const deny = useCallback(
    () => onResolve(approval.id, "denied"),
    [approval.id, onResolve]
  );
  const resolved =
    approval.state === "pending" ? null : resolvedCopy[approval.state];
  const pending = resolved === null;
  const questionId = `${approval.id}-question`;

  return (
    <section
      aria-labelledby={questionId}
      className={cn(
        "rounded-xl border px-3.5 py-3",
        pending
          ? "border-brand-line bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)]"
          : "bg-card"
      )}
    >
      <p className="text-fg-3 text-2xs mb-1 font-semibold tracking-[0.06em] uppercase">
        {pending ? "Approval needed" : "Approval"}
      </p>
      <h3 className="text-base font-semibold" id={questionId}>
        <MessageBody body={approval.question} />
      </h3>
      <p className="text-fg-2 mt-0.5 text-sm leading-[1.55]">
        {approval.detail}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {resolved === null ? (
          <>
            <Button onClick={approve} size="sm">
              <CheckIcon />
              Approve
            </Button>
            <Button onClick={deny} size="sm" variant="secondary">
              <XIcon />
              Deny
            </Button>
            <span className="text-fg-3 ml-1 text-xs">
              {author?.name ?? "The agent"} is waiting on you
            </span>
          </>
        ) : (
          <Badge aria-live="polite" variant={resolved.variant}>
            {resolved.label} by {resolver?.name ?? "a teammate"}
          </Badge>
        )}
      </div>
    </section>
  );
};

const checksTone: Record<ChecksState, { dot: string; label: string }> = {
  passing: { dot: "bg-green", label: "passing" },
  running: { dot: "bg-st-progress animate-pulse", label: "running" },
  failing: { dot: "bg-red", label: "failing" },
};

const openOnGitHub = () => notBuiltYet("Opening pull requests");

/** Pull request a worker opened, with diff size and checks. */
export const PullRequestCard = ({
  pr,
  sessionId,
}: {
  pr: PullRequestActivity;
  /** The author's session: adds "Review changes" (its workspace's Changes tab). */
  sessionId?: string;
}) => {
  const draft = pr.state === "draft";
  const Icon = draft ? GitPullRequestDraftIcon : GitPullRequestIcon;
  const checks = checksTone[pr.checks.state];

  return (
    <article
      aria-label={`Pull request #${pr.number}`}
      className="bg-card rounded-xl border px-3.5 py-3"
    >
      <div className="flex items-start gap-2.5">
        <Icon
          aria-hidden="true"
          className={cn(
            "mt-0.5 size-4 shrink-0",
            draft ? "text-fg-3" : "text-green"
          )}
          strokeWidth={1.8}
        />
        <div className="min-w-0 flex-1">
          <p className="text-base font-[450] [overflow-wrap:anywhere]">
            {pr.title}{" "}
            <span className="text-fg-3 tabular-nums">#{pr.number}</span>
          </p>
          <p className="text-fg-3 mt-1 flex min-w-0 items-center gap-1 text-xs">
            <GitBranchIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate font-mono text-[11px]">{pr.branch}</span>
          </p>
        </div>
        <Badge variant={draft ? "default" : "green"}>
          {draft ? "Draft" : "Ready for review"}
        </Badge>
      </div>
      <div className="border-divider text-fg-3 mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t pt-2.5 text-xs">
        <span className="tabular-nums">
          <span className="text-green">+{pr.additions}</span>{" "}
          <span className="text-red">−{pr.deletions}</span>
        </span>
        <span className="flex items-center gap-1 tabular-nums">
          <FileDiffIcon aria-hidden="true" className="size-3" />
          {pr.files} files
        </span>
        <span className="flex items-center gap-1.5 tabular-nums">
          <span
            aria-hidden="true"
            className={cn("size-1.5 rounded-full", checks.dot)}
          />
          {pr.checks.done}/{pr.checks.total} checks {checks.label}
        </span>
        <span className="ml-auto flex items-center gap-1">
          <Button onClick={openOnGitHub} size="sm" variant="ghost">
            <ExternalLinkIcon />
            <span className="max-sm:sr-only">View on GitHub</span>
          </Button>
          {sessionId ? (
            <Button asChild size="sm" variant="secondary">
              <Link
                params={{ sessionId }}
                search={{ tab: "changes" }}
                to="/sessions/$sessionId"
              >
                <FileSearchIcon />
                Review changes
              </Link>
            </Button>
          ) : null}
        </span>
      </div>
    </article>
  );
};

const orchestratorSlug = (id: string) => orchestratorById(id)?.slug ?? id;

/** Footer line under a hand-off: where the specialist's work stands now. */
const HandoffStatus = ({
  recalled,
  reportedAt,
  specialist,
}: {
  recalled: boolean;
  reportedAt: string | undefined;
  specialist: AgentParticipant | undefined;
}) => {
  if (recalled) {
    return (
      <span className="text-fg-3 flex items-center gap-1.5">
        <Undo2Icon aria-hidden="true" className="size-3" />
        Recalled · the work went back to Handoff
      </span>
    );
  }
  if (reportedAt) {
    return (
      <span className="text-fg-3 flex items-center gap-1.5">
        <CircleCheckIcon aria-hidden="true" className="text-green size-3" />
        Reported back at <time className="tabular-nums">{reportedAt}</time>
      </span>
    );
  }
  return specialist ? <AgentStateChip state={specialist.status} /> : null;
};

interface HandoffCardProps {
  from: AgentParticipant | undefined;
  handoff: HandoffActivity;
  onRecall: (orchestratorId: string) => void;
  /** Time of the specialist's report, once it has reported back. */
  reportedAt?: string;
  to: AgentParticipant | undefined;
}

/**
 * The lead hands a sub-task to a specialist orchestrator: who to whom, the
 * task, its scope and budget cap, and why it matched.
 */
export const HandoffCard = ({
  from,
  handoff,
  onRecall,
  reportedAt,
  to,
}: HandoffCardProps) => {
  const recall = useCallback(
    () => onRecall(handoff.toId),
    [handoff.toId, onRecall]
  );
  const recalled = to?.status === "paused";
  const canRecall = !(recalled || reportedAt);
  const toName = to?.name ?? "the specialist";
  const titleId = `${handoff.id}-title`;

  return (
    <article
      aria-labelledby={titleId}
      className="group/handoff bg-card overflow-hidden rounded-xl border"
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 pt-3 pb-2">
        <h3 className="flex min-w-0 items-center gap-2 text-sm" id={titleId}>
          <span className="flex items-center gap-1.5 font-semibold">
            <OrchestratorAvatar orchestratorId={handoff.fromId} size={20} />
            {from?.name ?? "Handoff"}
          </span>
          <ArrowRightIcon
            aria-hidden="true"
            className="text-fg-4 size-3.5 shrink-0"
            strokeWidth={1.8}
          />
          <span className="sr-only">handed off to</span>
          <span className="flex items-center gap-1.5 font-semibold">
            <OrchestratorAvatar orchestratorId={handoff.toId} size={20} />
            {toName}
          </span>
        </h3>
        <span className="text-fg-3 text-xs">Hand-off</span>
        <time className="text-fg-3 ml-auto text-xs tabular-nums">
          {handoff.at}
        </time>
      </header>
      <div className="px-3.5 pb-3">
        <p className="text-base leading-[1.55] font-[450] [overflow-wrap:anywhere]">
          <MessageBody body={handoff.task} />
        </p>
        <p className="text-fg-3 mt-1 text-xs">{handoff.reason}</p>
        <ul aria-label="Scope" className="mt-2.5 flex flex-wrap gap-1.5">
          {handoff.scope.map((item) => (
            <li key={item}>
              <Badge>{item}</Badge>
            </li>
          ))}
          <li>
            <Badge className="tabular-nums" variant="ghost">
              Cap {formatUsd(handoff.budget)}
            </Badge>
          </li>
        </ul>
      </div>
      <footer className="border-divider flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 border-t px-3.5 py-1.5 text-xs">
        <HandoffStatus
          recalled={recalled}
          reportedAt={reportedAt}
          specialist={to}
        />
        <span className="ml-auto flex items-center gap-1 transition-opacity sm:opacity-0 sm:group-focus-within/handoff:opacity-100 sm:group-hover/handoff:opacity-100">
          {canRecall ? (
            <Button onClick={recall} size="sm" variant="ghost">
              <Undo2Icon />
              Recall
            </Button>
          ) : null}
          <Button asChild size="sm" variant="secondary">
            <Link
              params={{ orchestratorId: orchestratorSlug(handoff.toId) }}
              to="/orchestrators/$orchestratorId"
            >
              Open {toName}
            </Link>
          </Button>
        </span>
      </footer>
    </article>
  );
};

const severityDot: Record<FindingSeverity, string> = {
  critical: "bg-red",
  high: "bg-orange",
  medium: "bg-amber",
  low: "bg-fg-3",
  info: "bg-fg-4",
};

const severityText: Record<FindingSeverity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

const verdictCopy: Record<
  ReportActivity["verdict"],
  { label: string; variant: "green" | "amber" | "red" }
> = {
  clear: { label: "All clear", variant: "green" },
  "action-needed": { label: "Action needed", variant: "amber" },
  blocked: { label: "Blocked", variant: "red" },
};

const countLabel = (count: number, noun: string) =>
  `${count} ${count === 1 ? noun : `${noun}s`}`;

interface ReportCardProps {
  /** How long the specialist took, from hand-off to report ("4m"). */
  duration?: string;
  report: ReportActivity;
  /** The lead posted after the report, so it has been reviewed. */
  reviewed: boolean;
  /** Who the report went to (the lead). */
  to: Participant | undefined;
  /** Workers the specialist spun up for this task. */
  workerCount: number;
}

/** A specialist reports back to the lead: verdict, findings, cost. */
export const ReportCard = ({
  duration,
  report,
  reviewed,
  to,
  workerCount,
}: ReportCardProps) => {
  const verdict = verdictCopy[report.verdict];
  const findingCount = report.findings.length;
  const toName = to?.name ?? "Handoff";
  const meta = [
    formatUsd(report.cost),
    countLabel(workerCount, "worker"),
    duration,
  ].filter(Boolean);

  return (
    <article
      aria-label={`Report to ${toName}`}
      className="bg-card overflow-hidden rounded-xl border"
    >
      <header className="flex items-center gap-2 px-3.5 pt-3 pb-1.5">
        <p className="text-fg-3 text-2xs font-semibold tracking-[0.06em] uppercase">
          {findingCount === 0
            ? "No findings"
            : countLabel(findingCount, "finding")}
        </p>
        <Badge className="ml-auto" variant={verdict.variant}>
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-current"
          />
          {verdict.label}
        </Badge>
      </header>
      <p className="px-3.5 pb-3 text-base leading-[1.55] [overflow-wrap:anywhere]">
        <MessageBody body={report.summary} />
      </p>
      {findingCount > 0 ? (
        <ul aria-label="Findings" className="border-divider border-t">
          {report.findings.map((finding) => (
            <li
              className="border-divider grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 border-b px-3.5 py-2 last:border-b-0"
              key={finding.id}
            >
              <span className="text-fg-2 flex h-5 items-center gap-1.5 text-xs font-medium">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    severityDot[finding.severity]
                  )}
                />
                {severityText[finding.severity]}
              </span>
              <span className="min-w-0">
                <span className="block text-sm leading-5 font-[450] [overflow-wrap:anywhere]">
                  {finding.title}
                </span>
                {finding.detail ? (
                  <span className="text-fg-2 mt-0.5 block text-xs leading-[1.5]">
                    {finding.detail}
                  </span>
                ) : null}
                {finding.ref ? (
                  <span className="text-fg-3 mt-0.5 block font-mono text-[11px] [overflow-wrap:anywhere]">
                    {finding.ref}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <footer className="border-divider text-fg-3 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-t px-3.5 py-2 text-xs">
        <span className="tabular-nums">{meta.join(" · ")}</span>
        {reviewed ? (
          <span className="text-fg-2 ml-auto flex items-center gap-1.5">
            <CheckIcon aria-hidden="true" className="text-green size-3" />
            Reviewed by
            <span className="text-foreground inline-flex items-center gap-1 font-medium">
              <OrchestratorAvatar orchestratorId={report.toId} size={14} />
              {toName}
            </span>
          </span>
        ) : (
          <span className="ml-auto">Waiting for {toName} to review</span>
        )}
      </footer>
    </article>
  );
};
