import {
  ArrowRight01Icon,
  BulbIcon,
  Edit02Icon,
  FileTextIcon,
  TerminalIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { memo, useCallback, useId, useMemo, useState } from "react";
import { Markdown } from "#/components/markdown.tsx";
import type { QueuedMessageView } from "#/components/sessions/session-queue.tsx";
import { QueuedMessage } from "#/components/sessions/session-queue.tsx";
import { JumpToLatest } from "#/components/thread/jump-to-latest.tsx";
import {
  MentionHandlesProvider,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { FoldChevron } from "#/components/thread/work-steps.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useStickToBottom } from "#/hooks/use-stick-to-bottom.ts";
import { stripAnsi } from "#/lib/strip-ansi.ts";
import type {
  Participant,
  ReviewVerdict,
  SessionItem,
} from "#/lib/thread-types.ts";
import type {
  GroupStep,
  GroupSummary,
  StepGroup,
  ToolCall,
  ToolResult,
  TranscriptBlock as TranscriptBlockData,
} from "#/lib/transcript-groups.ts";
import {
  groupDuration,
  groupSummaryText,
  latestTool,
  summarizeGroup,
  toTranscriptBlocks,
} from "#/lib/transcript-groups.ts";
import { useViewer, withViewer } from "#/lib/viewer.ts";

type ReviewItem = Extract<SessionItem, { type: "review" }>;

/**
 * Steps drawn at once. A busy agent's transcript holds up to 1000 items and
 * grows every second: only the latest steps are drawn, earlier ones on
 * request, so a live transcript never makes the page stutter.
 */
const TRANSCRIPT_WINDOW = 150;

/** `path` or `path:12-18`, as Read/Edit tool calls print them. */
const FILE_ARG = /^(?<path>[\w./-]+?)(?::(?<line>\d+(?:-\d+)?))?$/u;

const exitTone = (code: number | undefined) => {
  if (code === undefined) {
    return null;
  }
  return code === 0 ? "text-green" : "text-red";
};

/**
 * A repo path from a transcript or update. Sessions don't expose their files
 * yet (no diff or tree from the backend), so it renders as plain mono text;
 * `line` and `sessionId` are kept for when the workspace can open files.
 */
export const WorkspaceFileLink = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
  line?: string;
  path: string;
  sessionId: string | undefined;
}) => <span className={className}>{children}</span>;

const ToolCommand = ({
  call,
  sessionId,
}: {
  call: ToolCall;
  sessionId: string | undefined;
}) => {
  const match =
    call.tool === "Edit" || call.tool === "Read"
      ? FILE_ARG.exec(call.command)
      : null;
  const path = match?.groups?.path;
  if (!path) {
    return (
      <>
        {call.tool === "Bash" ? "$ " : null}
        {stripAnsi(call.command)}
      </>
    );
  }
  return (
    <WorkspaceFileLink
      line={match.groups?.line}
      path={path}
      sessionId={sessionId}
    >
      {stripAnsi(call.command)}
    </WorkspaceFileLink>
  );
};

const toolIcon = (tool: string) => {
  if (tool === "Bash") {
    return TerminalIcon;
  }
  if (tool === "Read") {
    return FileTextIcon;
  }
  if (tool === "Edit" || tool === "Write") {
    return Edit02Icon;
  }
  return Wrench01Icon;
};

/** The call's command on one line (the full text shows when expanded). */
const summaryOf = (call: ToolCall) =>
  stripAnsi(call.command).split("\n")[0] ?? "";

const ToolStatus = ({
  call,
  live,
  result,
}: {
  call?: ToolCall;
  live: boolean;
  result?: ToolResult;
}) => {
  const failed = result?.exitCode !== undefined && result.exitCode !== 0;
  if (failed) {
    return <Badge variant="red">exit {result?.exitCode}</Badge>;
  }
  if (call && !result && live) {
    return (
      <span className="text-fg-3 flex shrink-0 items-center gap-1.5">
        <span
          aria-hidden="true"
          className="bg-st-progress size-1.5 animate-pulse rounded-full"
        />
        running…
      </span>
    );
  }
  return null;
};

/**
 * One tool call as a compact row (icon, tool, command, status). The command
 * and its output stay folded until the row is opened.
 */
const ToolBlock = ({
  call,
  result,
  live,
  sessionId,
}: {
  call?: ToolCall;
  live: boolean;
  result?: ToolResult;
  sessionId: string | undefined;
}) => {
  const tone = exitTone(result?.exitCode);
  const glyph = call ? toolIcon(call.tool) : TerminalIcon;
  const expandable = Boolean(call || result);
  return (
    <Collapsible className="group/tool bg-sunken overflow-hidden rounded-lg border font-mono text-xs">
      <CollapsibleTrigger
        className="hover:bg-surface-2 flex h-8 w-full items-center gap-2 px-2.5 text-left outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)] disabled:pointer-events-none"
        disabled={!expandable}
      >
        <Icon
          aria-hidden="true"
          className="text-fg-3 size-3 shrink-0 transition-transform duration-200 group-data-[state=open]/tool:rotate-90"
          icon={ArrowRight01Icon}
        />
        <Icon
          aria-hidden="true"
          className="text-fg-3 size-3.5 shrink-0"
          icon={glyph}
        />
        <span className="text-fg-2 shrink-0 font-medium">
          {call?.tool ?? "Output"}
        </span>
        <span className="text-fg-3 min-w-0 flex-1 truncate">
          {call ? summaryOf(call) : null}
        </span>
        <ToolStatus call={call} live={live} result={result} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        {call ? (
          <div className="border-divider flex items-baseline gap-2 border-t px-3 py-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <ToolCommand call={call} sessionId={sessionId} />
            </span>
          </div>
        ) : null}
        {result ? (
          <div className="border-divider relative border-t">
            <pre
              className={cn(
                "text-fg-2 max-h-80 overflow-auto px-3 py-2 leading-[1.6] [overflow-wrap:anywhere] whitespace-pre-wrap",
                tone && "pr-14"
              )}
            >
              {stripAnsi(result.output)}
            </pre>
            {tone ? (
              <span className={cn("absolute top-2 right-3", tone)}>
                exit {result.exitCode}
              </span>
            ) : null}
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
};

const verdictCopy: Record<
  ReviewVerdict,
  { label: string; variant: "default" | "green" | "red" }
> = {
  comment: { label: "Commented", variant: "default" },
  "request-changes": { label: "Changes requested", variant: "red" },
  approve: { label: "Approved", variant: "green" },
};

const ReviewBlock = ({
  author,
  item,
  sessionId,
}: {
  author: Participant | undefined;
  item: ReviewItem;
  sessionId: string | undefined;
}) => {
  const verdict = verdictCopy[item.verdict];
  const count = item.comments.length;
  return (
    <div className="flex gap-2.5">
      <ParticipantAvatar participant={author} size={22} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="text-sm font-semibold">
            {author?.name ?? "Unknown"}
          </span>
          <Badge variant={verdict.variant}>{verdict.label}</Badge>
          {count > 0 ? (
            <span className="text-fg-3 text-xs tabular-nums">
              {count} {count === 1 ? "comment" : "comments"}
            </span>
          ) : null}
        </p>
        {item.text ? (
          <p className="mt-0.5 text-base leading-[1.55] [overflow-wrap:anywhere]">
            {item.text}
          </p>
        ) : null}
        {count > 0 ? (
          <ul className="divide-divider mt-1.5 divide-y rounded-lg border">
            {item.comments.map((comment) => (
              <li
                className="px-3 py-2"
                key={`${comment.path}:${comment.line}:${comment.body}`}
              >
                <WorkspaceFileLink
                  className="text-fg-3 font-mono text-[12px]"
                  line={String(comment.line)}
                  path={comment.path}
                  sessionId={sessionId}
                >
                  {comment.path}:{comment.line}
                </WorkspaceFileLink>
                <p className="text-sm leading-[1.55] [overflow-wrap:anywhere]">
                  {comment.body}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
};

const ThoughtRow = ({ text }: { text: string }) => (
  <p className="text-fg-2 flex gap-2 text-sm leading-[1.55] italic">
    <Icon
      aria-hidden="true"
      className="text-fg-4 mt-[3px] size-3.5 shrink-0"
      icon={BulbIcon}
    />
    <span>
      <span className="sr-only">Thought: </span>
      {text}
    </span>
  </p>
);

/**
 * A thought on its own between two messages: one quiet "Thought" line,
 * closed until someone opens it (like the orchestrator's steps).
 */
const ThoughtFold = ({ text }: { text: string }) => {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const id = useId();
  return (
    <div data-open={open} data-slot="thought-fold">
      <button
        aria-controls={id}
        aria-expanded={open}
        className="text-fg-3 hover:text-fg-2 focus-visible:text-fg-2 -mx-1 inline-flex min-h-7 items-center gap-1.5 rounded-md px-1 text-sm transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={toggle}
        type="button"
      >
        <Icon aria-hidden="true" className="size-3.5" icon={BulbIcon} />
        Thought
        <FoldChevron open={open} />
      </button>
      <Collapse className="pt-1 pl-5" id={id} open={open}>
        <p className="text-fg-2 text-sm leading-[1.55] italic">{text}</p>
      </Collapse>
    </div>
  );
};

/** One icon per kind of step in the group (commands, edits, reads, other). */
const groupIcons = (summary: GroupSummary) =>
  [
    summary.commands > 0 ? TerminalIcon : null,
    summary.edited > 0 ? Edit02Icon : null,
    summary.reads > 0 ? FileTextIcon : null,
    summary.other > 0 ? Wrench01Icon : null,
  ].filter((icon) => icon !== null);

/**
 * Tool calls and thoughts between two messages as one row: what kinds of
 * work it did, how much and how long; a red dot when a step failed; the
 * step in progress while it runs. Opens into the full list (each tool row
 * still folds out its output).
 */
const StepGroupBlock = ({
  group,
  running,
  sessionId,
}: {
  group: StepGroup;
  running: boolean;
  sessionId: string | undefined;
}) => {
  const summary = summarizeGroup(group.steps);
  const duration = groupDuration(group.steps);
  const current = running ? latestTool(group.steps) : undefined;
  return (
    <Collapsible className="group/steps" data-slot="step-group">
      <CollapsibleTrigger className="text-fg-2 hover:bg-surface-2 -mx-2 flex min-h-8 w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 text-left text-sm outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]">
        <Icon
          aria-hidden="true"
          className="text-fg-3 size-3 shrink-0 transition-transform duration-200 group-data-[state=open]/steps:rotate-90"
          icon={ArrowRight01Icon}
        />
        <span aria-hidden="true" className="text-fg-3 flex shrink-0 gap-1">
          {groupIcons(summary).map((icon) => (
            <Icon className="size-3.5" icon={icon} key={String(icon)} />
          ))}
        </span>
        <span className="text-fg-2 shrink-0 font-medium">
          {groupSummaryText(summary)}
        </span>
        {duration ? (
          <span className="text-fg-3 shrink-0 tabular-nums">· {duration}</span>
        ) : null}
        {summary.failed ? (
          <span className="flex shrink-0 items-center">
            <span aria-hidden="true" className="bg-red size-1.5 rounded-full" />
            <span className="sr-only">, a step failed</span>
          </span>
        ) : null}
        {current?.call ? (
          <span className="text-fg-3 flex min-w-0 flex-1 items-center gap-1.5 font-mono text-xs">
            <span
              aria-hidden="true"
              className="bg-st-progress size-1.5 shrink-0 animate-pulse rounded-full"
            />
            <span className="truncate">
              <span className="sr-only">Now: </span>
              {summaryOf(current.call)}
            </span>
          </span>
        ) : null}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="border-divider mt-1.5 ml-[5px] flex flex-col gap-1.5 border-l pl-3.5">
          {group.steps.map((step, index) => (
            <li key={step.id}>
              {step.type === "tool" ? (
                <ToolBlock
                  call={step.call}
                  live={running && index === group.steps.length - 1}
                  result={step.result}
                  sessionId={sessionId}
                />
              ) : (
                <ThoughtRow text={step.text} />
              )}
            </li>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
};

interface TranscriptBlockProps {
  authors: ReadonlyMap<string, Participant> | undefined;
  block: TranscriptBlockData;
  /** The transcript's newest block (a running group shows its step). */
  last: boolean;
  live: boolean;
  sessionId: string | undefined;
}

const TranscriptBlockView = ({
  authors,
  block,
  last,
  live,
  sessionId,
}: TranscriptBlockProps) => {
  const viewer = useViewer();
  if (block.type === "tool") {
    return (
      <ToolBlock
        call={block.call}
        live={live}
        result={block.result}
        sessionId={sessionId}
      />
    );
  }
  if (block.type === "thought") {
    return <ThoughtFold text={block.text} />;
  }
  if (block.type === "group") {
    return (
      <StepGroupBlock
        group={block}
        running={live && last}
        sessionId={sessionId}
      />
    );
  }
  const known = authors?.get(block.authorId);
  const author = known && withViewer(known, viewer);
  if (block.type === "review") {
    return <ReviewBlock author={author} item={block} sessionId={sessionId} />;
  }
  return (
    <div className="flex gap-2.5">
      <ParticipantAvatar participant={author} size={22} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{author?.name ?? "Unknown"}</p>
        <Markdown
          className="text-base leading-[1.55] [overflow-wrap:anywhere]"
          text={block.text}
        />
      </div>
    </div>
  );
};

/** Whether two steps draw the same (items never change once stored). */
const sameStep = (a: GroupStep, b: GroupStep): boolean => {
  if (a.id !== b.id || a.type !== b.type) {
    return false;
  }
  if (a.type === "tool" && b.type === "tool") {
    return (
      a.call?.id === b.call?.id &&
      a.result?.id === b.result?.id &&
      a.result?.output === b.result?.output
    );
  }
  return a === b || JSON.stringify(a) === JSON.stringify(b);
};

const isGroupStep = (block: TranscriptBlockData): block is GroupStep =>
  block.type === "tool" || block.type === "thought";

/** Whether two blocks draw the same (a group: the same steps, in order). */
const sameBlock = (a: TranscriptBlockData, b: TranscriptBlockData): boolean => {
  if (a.type === "group" && b.type === "group") {
    return (
      a.id === b.id &&
      a.steps.length === b.steps.length &&
      a.steps.every((step, index) => {
        const other = b.steps[index];
        return other !== undefined && sameStep(step, other);
      })
    );
  }
  if (isGroupStep(a) && isGroupStep(b)) {
    return sameStep(a, b);
  }
  return a.id === b.id && (a === b || JSON.stringify(a) === JSON.stringify(b));
};

/**
 * One step, redrawn only when it changed: a new item arriving must not
 * redraw the steps before it.
 */
const TranscriptBlock = memo(
  TranscriptBlockView,
  (prev: TranscriptBlockProps, next: TranscriptBlockProps) =>
    prev.live === next.live &&
    prev.last === next.last &&
    prev.authors === next.authors &&
    prev.sessionId === next.sessionId &&
    sameBlock(prev.block, next.block)
);

/** Thought / tool call + terminal output / message / review transcript of one session. */
export const SessionTranscript = ({
  authors,
  className,
  empty,
  items,
  label,
  live,
  onCancelQueued,
  queued,
  queuedNote,
  sessionId,
}: {
  /** People and agents who author transcript messages, by participant id. */
  authors?: ReadonlyMap<string, Participant>;
  /** Overrides the list's padding (the workspace column is narrower). */
  className?: string;
  /** Shown instead of the list when there are no items yet. */
  empty?: ReactNode;
  items: SessionItem[];
  label: string;
  /** Show an in-progress marker on a trailing tool call without output. */
  live: boolean;
  /** Takes back one of the viewer's queued messages. */
  onCancelQueued?: (id: string) => void;
  /** People's messages waiting for the agent's turn to end, oldest first. */
  queued?: readonly QueuedMessageView[];
  /** What a queued message waits for ("Sent when Fixer finishes this step"). */
  queuedNote?: string;
  /** Links Read/Edit files and review comments into this session's workspace. */
  sessionId?: string;
}) => {
  const blocks = useMemo(() => toTranscriptBlocks(items), [items]);
  const waiting = queued ?? [];
  const showEmpty =
    items.length === 0 && waiting.length === 0 && Boolean(empty);
  const [shown, setShown] = useState(TRANSCRIPT_WINDOW);
  const visible = blocks.length > shown ? blocks.slice(-shown) : blocks;
  const hidden = blocks.length - visible.length;
  const showEarlier = useCallback(
    () => setShown((count) => count + TRANSCRIPT_WINDOW),
    []
  );
  // Follow new items and streaming output only while the reader is at the end.
  const scroll = useStickToBottom<HTMLDivElement, HTMLOListElement>({
    itemCount: items.length + waiting.length,
    ready: !showEmpty,
  });
  const { scrollToBottom } = scroll;
  const jumpToLatest = useCallback(
    () => scrollToBottom({ behavior: "smooth" }),
    [scrollToBottom]
  );

  if (showEmpty) {
    return (
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pt-4 pb-6 max-sm:px-4",
          className
        )}
      >
        {empty}
      </div>
    );
  }

  const list = (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto" ref={scroll.scrollRef}>
        <ol
          aria-label={label}
          className={cn(
            "flex flex-col gap-3.5 px-6 pt-4 pb-6 max-sm:px-4",
            className
          )}
          ref={scroll.contentRef}
        >
          {hidden > 0 ? (
            <li className="flex justify-center">
              <Button
                className="text-fg-3"
                onClick={showEarlier}
                size="sm"
                variant="ghost"
              >
                {`Show ${Math.min(hidden, TRANSCRIPT_WINDOW)} earlier steps`}
              </Button>
            </li>
          ) : null}
          {visible.map((block, index) => (
            <li key={block.id}>
              <TranscriptBlock
                authors={authors}
                block={block}
                last={index === visible.length - 1}
                live={live}
                sessionId={sessionId}
              />
            </li>
          ))}
          {waiting.map((message) => (
            <li key={message._id}>
              <QueuedMessage
                author={authors?.get(message.authorId)}
                message={message}
                note={queuedNote}
                onCancel={onCancelQueued}
              />
            </li>
          ))}
        </ol>
      </div>
      <JumpToLatest
        noun="update"
        onClick={jumpToLatest}
        unreadCount={scroll.unreadCount}
        visible={!scroll.isAtBottom}
      />
    </div>
  );
  return authors ? (
    <MentionHandlesProvider participants={authors}>
      {list}
    </MentionHandlesProvider>
  ) : (
    list
  );
};
