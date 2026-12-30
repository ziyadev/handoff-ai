import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  ArrowRight02Icon,
  ArrowTurnBackwardIcon,
  CheckmarkCircle02Icon,
  FileDiffIcon,
  FileSearchIcon,
  GitBranchIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  LinkSquare02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { MessageParts } from "#/components/artifacts/message-parts.tsx";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { AttachmentStrip } from "#/components/files/attachment-strip.tsx";
import { FileChip } from "#/components/files/file-chip.tsx";
import { FilesScope } from "#/components/files/files-scope.tsx";
import { InlineMarkdown, Markdown } from "#/components/markdown.tsx";
import { Disclosure } from "#/components/thread/disclosure.tsx";
import {
  AgentStateChip,
  formatUsd,
  noChecksLabel,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { HandoffCardFooter } from "#/lib/handoff-card-status.ts";
import {
  handoffCardFooter,
  handoffCardOpen,
} from "#/lib/handoff-card-status.ts";
import { localPathOf } from "#/lib/presented-files.ts";
import type {
  AgentParticipant,
  ChecksState,
  FindingSeverity,
  HandoffActivity,
  Participant,
  PullRequestActivity,
  ReportActivity,
  SignalActivity,
} from "#/lib/thread-types.ts";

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
      <span className="text-fg-3 font-mono text-[12px]">{signal.issueKey}</span>
      <Badge className="ml-auto" variant="red">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
        {signal.environment}
      </Badge>
    </header>
    <div className="px-3.5 pb-3">
      <p className="text-base leading-[1.45] font-[450] [overflow-wrap:anywhere]">
        {signal.title}
      </p>
      <p className="text-fg-3 mt-1 font-mono text-[12px] [overflow-wrap:anywhere]">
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

const checksTone: Record<ChecksState, { dot: string; label: string }> = {
  passing: { dot: "bg-green", label: "passing" },
  running: { dot: "bg-st-progress animate-pulse", label: "running" },
  failing: { dot: "bg-red", label: "failing" },
};

/** No checks reported yet: neutral, never "passing". */
const NO_CHECKS_TONE = { dot: "bg-fg-4" } as const;

const prBadge: Record<
  PullRequestActivity["state"],
  { label: string; variant: "default" | "green" | "blue" }
> = {
  draft: { label: "Draft", variant: "default" },
  open: { label: "Ready for review", variant: "green" },
  merged: { label: "Merged", variant: "blue" },
  closed: { label: "Closed", variant: "default" },
};

const prIconTone: Record<PullRequestActivity["state"], string> = {
  draft: "text-fg-3",
  open: "text-green",
  merged: "text-blue",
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
            <span className="truncate font-mono text-[12px]">{pr.branch}</span>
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
const HandoffStatus = ({ footer }: { footer: HandoffCardFooter }) => {
  switch (footer.kind) {
    case "settled":
      return (
        <span className="flex min-w-0 items-center gap-2">
          <Badge data-handoff-card-status={footer.status} variant={footer.tone}>
            <span
              aria-hidden="true"
              className="size-1.5 rounded-full bg-current"
            />
            {footer.label}
          </Badge>
          {footer.detail ? (
            <span className="text-fg-3 min-w-0 truncate" title={footer.detail}>
              {footer.detail}
            </span>
          ) : null}
        </span>
      );
    case "recalled":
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
    case "reported":
      return (
        <span className="text-fg-3 flex items-center gap-1.5">
          <Icon
            aria-hidden="true"
            className="text-green size-3"
            icon={CheckmarkCircle02Icon}
          />
          Reported back at <time className="tabular-nums">{footer.at}</time>
        </span>
      );
    case "live":
      return (
        <span className="contents" data-handoff-card-status={footer.state}>
          <AgentStateChip state={footer.state} />
        </span>
      );
    default:
      return null;
  }
};

/** A real activity id (Convex ids carry no ":"; local placeholders may). */
const cardStatusArgs = (id: string) =>
  id.length > 0 && !id.includes(":")
    ? { activityId: id as Id<"threadActivities"> }
    : "skip";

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
 * task, its scope, and why it matched.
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
  // The card is posted once: how its work ended is read live.
  const { data: settled } = useQuery(
    convexQuery(api.agentHandoffs.cardStatus, cardStatusArgs(handoff.id))
  );
  const recalled = to?.status === "paused";
  const footer = handoffCardFooter({
    recalled,
    reportedAt,
    settled,
    specialistState: to?.status,
  });
  const canRecall = onRecall !== undefined && handoffCardOpen(footer);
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
        </ul>
      </div>
      <footer className="border-divider flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 border-t px-3.5 py-1.5 text-xs">
        <HandoffStatus footer={footer} />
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
  <Disclosure before={before} closeLabel="Hide brief" openLabel="Show brief">
    <Markdown
      className="bg-sunken text-fg-2 max-h-80 overflow-y-auto rounded-lg border px-3 py-2 text-sm leading-[1.55] [overflow-wrap:anywhere]"
      text={task}
    />
  </Disclosure>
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

/** The card's headline after the agent's name, by how the work ended. */
const verdictCopy: Record<
  ReportActivity["verdict"],
  { badge?: { label: string; variant: "amber" | "red" }; outcome: string }
> = {
  clear: { outcome: "finished" },
  "action-needed": {
    outcome: "finished",
    badge: { label: "Needs a decision", variant: "amber" },
  },
  blocked: {
    outcome: "couldn't finish",
    badge: { label: "Couldn't finish", variant: "red" },
  },
};

const countLabel = (count: number, noun: string) =>
  `${count} ${count === 1 ? noun : `${noun}s`}`;

interface ReportCardProps {
  /** How long the agent took, from hand-off to report ("4m"). */
  duration?: string;
  /** Who did the work (the report's author). */
  from: Participant | undefined;
  report: ReportActivity;
  /** The lead posted after the report, so it has been read. */
  reviewed: boolean;
  /** Who the report went to (the lead). */
  to: Participant | undefined;
  /** Agents the team lead brought in for this task. */
  workerCount: number;
}

const LINE_SUFFIX = /:\d+(?::\d+)?$/u;

/**
 * Where a finding points: a file the report presents as a chip that opens
 * it, else the text.
 */
const FindingRef = ({ value }: { value: string }) => {
  const text = (
    <span className="text-fg-3 mt-0.5 block font-mono text-[12px] [overflow-wrap:anywhere]">
      {value}
    </span>
  );
  const path = localPathOf(value.replace(LINE_SUFFIX, ""));
  if (!path) {
    return text;
  }
  return <FileChip path={path}>{text}</FileChip>;
};

/**
 * An agent's result, in plain words: "Reply Writer finished", the summary,
 * the files it made, and the details as a short list (a severity dot only
 * above Info). The footer shows time and cost only when there is some.
 */
export const ReportCard = ({
  duration,
  from,
  report,
  reviewed,
  to,
  workerCount,
}: ReportCardProps) => {
  const verdict = verdictCopy[report.verdict];
  const findingCount = report.findings.length;
  const fromName = from?.name ?? "The agent";
  const toName = to?.name ?? "Handoff";
  const titleId = `${report.id}-title`;
  const meta = [
    duration ? `Took ${duration}` : undefined,
    workerCount > 0 ? `with ${countLabel(workerCount, "agent")}` : undefined,
    report.cost > 0 ? formatUsd(report.cost) : undefined,
  ].filter(Boolean);

  return (
    <FilesScope files={report.attachments}>
      <article
        aria-labelledby={titleId}
        className="bg-card overflow-hidden rounded-xl border"
      >
        <header className="flex items-center gap-2 px-3.5 pt-3 pb-1">
          <h3 className="min-w-0 truncate text-sm font-semibold" id={titleId}>
            {fromName} {verdict.outcome}
          </h3>
          {verdict.badge ? (
            <Badge className="ml-auto" variant={verdict.badge.variant}>
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-current"
              />
              {verdict.badge.label}
            </Badge>
          ) : null}
        </header>
        <div className="px-3.5 pb-3">
          <p className="text-base leading-[1.55] [overflow-wrap:anywhere]">
            <InlineMarkdown text={report.summary} />
          </p>
          <AttachmentStrip files={report.attachments} />
          <MessageParts
            activityId={report.id}
            artifacts={report.artifacts}
            blocks={report.blocks}
            chat={false}
            threadId={undefined}
          />
        </div>
        {findingCount > 0 ? (
          <section
            aria-label="Details"
            className="border-divider border-t px-3.5 pt-1.5 pb-1.5"
          >
            {/* How it was checked stays folded: the summary says what matters. */}
            <Disclosure
              closeLabel="Hide details"
              openLabel={`Details · How it was checked (${findingCount})`}
            >
              <ul className="flex flex-col gap-1.5">
                {report.findings.map((finding) => {
                  const marked = finding.severity !== "info";
                  return (
                    <li className="flex gap-2" key={finding.id}>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "mt-[7px] size-1.5 shrink-0 rounded-full",
                          marked ? severityDot[finding.severity] : "bg-fg-4"
                        )}
                      />
                      <span className="min-w-0">
                        <span className="block text-sm leading-5 [overflow-wrap:anywhere]">
                          {marked ? (
                            <span className="sr-only">
                              {severityText[finding.severity]}:{" "}
                            </span>
                          ) : null}
                          <InlineMarkdown text={finding.title} />
                        </span>
                        {finding.detail ? (
                          <span className="text-fg-2 mt-0.5 block text-xs leading-[1.5]">
                            <InlineMarkdown text={finding.detail} />
                          </span>
                        ) : null}
                        {finding.ref ? (
                          <FindingRef value={finding.ref} />
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Disclosure>
          </section>
        ) : null}
        <footer className="border-divider text-fg-3 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-t px-3.5 py-2 text-xs">
          {meta.length > 0 ? (
            <span className="tabular-nums">{meta.join(" · ")}</span>
          ) : null}
          {reviewed ? (
            <span className="text-fg-2 ml-auto flex items-center gap-1.5">
              <Icon
                aria-hidden="true"
                className="text-green size-3"
                icon={Tick02Icon}
              />
              Seen by
              <span className="text-foreground inline-flex items-center gap-1 font-medium">
                <ParticipantAvatar participant={to} size={14} />
                {toName}
              </span>
            </span>
          ) : (
            <span className="ml-auto">Sent to {toName}</span>
          )}
        </footer>
      </article>
    </FilesScope>
  );
};
