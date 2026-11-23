import type { Capability } from "@handoff/backend/convex/permissions";
import {
  ArrowRight01Icon,
  ArrowRight02Icon,
  ArrowTurnBackwardIcon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  FileDiffIcon,
  FileSearchIcon,
  GitBranchIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  LinkSquare02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { InlineMarkdown, Markdown } from "#/components/markdown.tsx";
import {
  AgentStateChip,
  formatUsd,
  noChecksLabel,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  AgentParticipant,
  ApprovalActivity,
  ApprovalAnswer,
  ApprovalChange,
  ChecksState,
  FindingSeverity,
  HandoffActivity,
  Participant,
  PullRequestActivity,
  ReportActivity,
  SignalActivity,
} from "#/lib/thread-types.ts";
import { useCan } from "#/lib/workspace.ts";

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
  ApprovalAnswer,
  { label: string; variant: "green" | "red" }
> = {
  approved: { label: "Approved", variant: "green" },
  denied: { label: "Denied", variant: "red" },
};

/** The badge under an answered or replaced approval. */
const ResolvedApproval = ({
  approval,
  resolver,
}: {
  approval: ApprovalActivity;
  resolver: Participant | undefined;
}) => {
  if (approval.state === "superseded") {
    return (
      <span className="text-fg-3 text-xs">
        {approval.supersededReason === "bypass"
          ? "Withdrawn: thread switched to Bypass permissions"
          : "Replaced by a newer request below"}
      </span>
    );
  }
  if (approval.state === "pending") {
    return null;
  }
  const resolved = resolvedCopy[approval.state];
  return (
    <>
      <Badge aria-live="polite" variant={resolved.variant}>
        {resolved.label} by {resolver?.name ?? "a teammate"}
      </Badge>
      {approval.used ? (
        <span className="text-fg-3 inline-flex items-center gap-1 text-xs">
          <Icon aria-hidden="true" className="size-3" icon={Tick02Icon} />
          Used
        </span>
      ) : null}
    </>
  );
};

/**
 * A workspace change's diff (server-computed): what it touches, then one
 * row per field, `old -> new`. Shared by the timeline card and the inbox.
 */
export const ChangeDiff = ({ change }: { change: ApprovalChange }) => (
  <div className="bg-sunken mt-2 rounded-lg border px-3 py-2">
    <p className="text-fg-3 text-xs">
      Changes <span className="text-fg-2 font-medium">{change.target}</span>
    </p>
    {change.rows.length > 0 ? (
      <dl className="mt-1 flex flex-col gap-0.5">
        {change.rows.map((row) => (
          <div
            className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 font-mono text-xs"
            key={row.field}
          >
            <dt className="text-fg-3">{row.field}</dt>
            <dd className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 [overflow-wrap:anywhere]">
              <span className="text-fg-3">{row.before}</span>
              <Icon
                aria-label="becomes"
                className="text-fg-4 size-3 shrink-0 self-center"
                icon={ArrowRight02Icon}
              />
              <span className="text-foreground">{row.after}</span>
            </dd>
          </div>
        ))}
      </dl>
    ) : null}
  </div>
);

/** Whether the viewer may approve (a workspace change needs its capability). */
export const useCanApprove = (change: ApprovalChange | undefined): boolean => {
  const allowed = useCan((change?.capability ?? "thread:create") as Capability);
  return change ? allowed : true;
};

interface ApprovalCardProps {
  approval: ApprovalActivity;
  author: Participant | undefined;
  onResolve: (id: string, state: ApprovalAnswer) => void;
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
  const pending = approval.state === "pending";
  const questionId = `${approval.id}-question`;
  const canApprove = useCanApprove(approval.change);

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
        {approval.purpose ? (
          <span className="font-normal tracking-normal normal-case">
            {" "}
            · {approval.purpose}
          </span>
        ) : null}
      </p>
      <h3 className="text-base font-semibold" id={questionId}>
        <InlineMarkdown text={approval.question} />
      </h3>
      <p className="text-fg-2 mt-0.5 text-sm leading-[1.55]">
        <InlineMarkdown text={approval.detail} />
      </p>
      {approval.change ? <ChangeDiff change={approval.change} /> : null}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {pending ? (
          <>
            {canApprove ? (
              <Button onClick={approve} size="sm">
                <Icon icon={Tick02Icon} />
                Approve
              </Button>
            ) : null}
            <Button onClick={deny} size="sm" variant="secondary">
              <Icon icon={Cancel01Icon} />
              Deny
            </Button>
            <span className="text-fg-3 ml-1 text-xs">
              {canApprove
                ? `${author?.name ?? "The agent"} is waiting on you`
                : `Needs someone with ${approval.change?.capability ?? "access"} to approve`}
            </span>
          </>
        ) : (
          <ResolvedApproval approval={approval} resolver={resolver} />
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

/** No checks reported yet: neutral, never "passing". */
const NO_CHECKS_TONE = { dot: "bg-fg-4" } as const;

const prBadge: Record<
  PullRequestActivity["state"],
  { label: string; variant: "default" | "green" | "violet" }
> = {
  draft: { label: "Draft", variant: "default" },
  open: { label: "Ready for review", variant: "green" },
  merged: { label: "Merged", variant: "violet" },
  closed: { label: "Closed", variant: "default" },
};

const prIconTone: Record<PullRequestActivity["state"], string> = {
  draft: "text-fg-3",
  open: "text-green",
  merged: "text-violet",
  closed: "text-fg-3",
};

/** Pull request a worker opened, with diff size and checks. */
export const PullRequestCard = ({
  pr,
  sessionId,
}: {
  pr: PullRequestActivity;
  /** The author's session: adds "Review changes" (its workspace's Changes tab). */
  sessionId?: string;
}) => {
  const glyph =
    pr.state === "draft" ? GitPullRequestDraftIcon : GitPullRequestIcon;
  const noChecks = pr.checks.total === 0;
  const checks = noChecks ? NO_CHECKS_TONE : checksTone[pr.checks.state];
  const badge = prBadge[pr.state];

  return (
    <article
      aria-label={`Pull request #${pr.number}`}
      className="bg-card rounded-xl border px-3.5 py-3"
    >
      <div className="flex items-start gap-2.5">
        <Icon
          aria-hidden="true"
          className={cn("mt-0.5 size-4 shrink-0", prIconTone[pr.state])}
          icon={glyph}
        />
        <div className="min-w-0 flex-1">
          <p className="text-base font-[450] [overflow-wrap:anywhere]">
            {pr.title}{" "}
            <span className="text-fg-3 tabular-nums">#{pr.number}</span>
          </p>
          <p className="text-fg-3 mt-1 flex min-w-0 items-center gap-1 text-xs">
            <Icon
              aria-hidden="true"
              className="size-3 shrink-0"
              icon={GitBranchIcon}
            />
            <span className="truncate font-mono text-[11px]">{pr.branch}</span>
          </p>
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      <div className="border-divider text-fg-3 mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t pt-2.5 text-xs">
        <span className="tabular-nums">
          <span className="text-green">+{pr.additions}</span>{" "}
          <span className="text-red">−{pr.deletions}</span>
        </span>
        <span className="flex items-center gap-1 tabular-nums">
          <Icon aria-hidden="true" className="size-3" icon={FileDiffIcon} />
          {pr.files} files
        </span>
        <span className="flex items-center gap-1.5 tabular-nums">
          <span
            aria-hidden="true"
            className={cn("size-1.5 rounded-full", checks.dot)}
          />
          {noChecks
            ? noChecksLabel(pr)
            : `${pr.checks.done}/${pr.checks.total} checks ${checksTone[pr.checks.state].label}`}
        </span>
        <span className="ml-auto flex items-center gap-1">
          {pr.url ? (
            <Button asChild size="sm" variant="ghost">
              <a href={pr.url} rel="noopener noreferrer" target="_blank">
                <Icon icon={LinkSquare02Icon} />
                <span className="max-sm:sr-only">View on GitHub</span>
              </a>
            </Button>
          ) : null}
          {sessionId ? (
            <Button asChild size="sm" variant="secondary">
              <Link
                params={{ sessionId }}
                search={{ tab: "changes" }}
                to="/sessions/$sessionId"
              >
                <Icon icon={FileSearchIcon} />
                Review changes
              </Link>
            </Button>
          ) : null}
        </span>
      </div>
    </article>
  );
};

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
        <Icon
          aria-hidden="true"
          className="size-3"
          icon={ArrowTurnBackwardIcon}
        />
        Recalled · the work went back to Handoff
      </span>
    );
  }
  if (reportedAt) {
    return (
      <span className="text-fg-3 flex items-center gap-1.5">
        <Icon
          aria-hidden="true"
          className="text-green size-3"
          icon={CheckmarkCircle02Icon}
        />
        Reported back at <time className="tabular-nums">{reportedAt}</time>
      </span>
    );
  }
  return specialist ? <AgentStateChip state={specialist.status} /> : null;
};

interface HandoffCardProps {
  from: AgentParticipant | undefined;
  handoff: HandoffActivity;
  /** Absent when recalling isn't available (no backend action yet). */
  onRecall?: (orchestratorId: string) => void;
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
    () => onRecall?.(handoff.toId),
    [handoff.toId, onRecall]
  );
  const recalled = to?.status === "paused";
  const canRecall = onRecall !== undefined && !(recalled || reportedAt);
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
            <ParticipantAvatar participant={from} size={20} />
            {from?.name ?? "Handoff"}
          </span>
          <Icon
            aria-hidden="true"
            className="text-fg-4 size-3.5 shrink-0"
            icon={ArrowRight02Icon}
          />
          <span className="sr-only">handed off to</span>
          <span className="flex items-center gap-1.5 font-semibold">
            <ParticipantAvatar participant={to} size={20} />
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
          <InlineMarkdown text={briefSummary(handoff.summary, handoff.task)} />
        </p>
        <p className="text-fg-3 mt-1 text-xs">{handoff.reason}</p>
        <div className="mt-1">
          <BriefDisclosure task={handoff.task} />
        </div>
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
              <Icon icon={ArrowTurnBackwardIcon} />
              Recall
            </Button>
          ) : null}
          <Button asChild size="sm" variant="secondary">
            <Link
              params={{ orchestratorId: to?.slug ?? handoff.toId }}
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

const SUMMARY_MAX = 140;
const COLLAPSE_SPACE = /\s+/gu;

/** The card's one-liner: the orchestrator's summary, else the brief cut at a word. */
export const briefSummary = (summary: string | undefined, task: string) => {
  const given = summary?.trim();
  if (given) {
    return given;
  }
  const flat = task.replace(COLLAPSE_SPACE, " ").trim();
  if (flat.length <= SUMMARY_MAX) {
    return flat;
  }
  const cut = flat.slice(0, SUMMARY_MAX - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > SUMMARY_MAX / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
};

/**
 * "Show brief": the full task, collapsed by default and scroll-capped when
 * open. `before` sits ahead of the toggle on the same row (e.g. "Open session").
 */
export const BriefDisclosure = ({
  before,
  task,
}: {
  before?: ReactNode;
  task: string;
}) => (
  <Collapsible className="flex flex-wrap items-center gap-1">
    {before}
    <CollapsibleTrigger asChild>
      <Button
        className={cn("group/brief text-fg-2", before ? null : "-ml-2")}
        size="sm"
        variant="ghost"
      >
        <Icon
          aria-hidden="true"
          className="transition-transform duration-200 group-data-[state=open]/brief:rotate-90"
          icon={ArrowRight01Icon}
        />
        <span className="group-data-[state=open]/brief:hidden">Show brief</span>
        <span className="hidden group-data-[state=open]/brief:inline">
          Hide brief
        </span>
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent className="basis-full">
      <Markdown
        className="bg-sunken text-fg-2 max-h-80 overflow-y-auto rounded-lg border px-3 py-2 text-sm leading-[1.55] [overflow-wrap:anywhere]"
        text={task}
      />
    </CollapsibleContent>
  </Collapsible>
);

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
        <InlineMarkdown text={report.summary} />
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
                  <InlineMarkdown text={finding.title} />
                </span>
                {finding.detail ? (
                  <span className="text-fg-2 mt-0.5 block text-xs leading-[1.5]">
                    <InlineMarkdown text={finding.detail} />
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
            <Icon
              aria-hidden="true"
              className="text-green size-3"
              icon={Tick02Icon}
            />
            Reviewed by
            <span className="text-foreground inline-flex items-center gap-1 font-medium">
              <ParticipantAvatar participant={to} size={14} />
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
