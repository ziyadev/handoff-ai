import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { LightbulbIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import {
  MessageBody,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { sessionAuthors } from "#/lib/mock-sessions.ts";
import type {
  Participant,
  ReviewVerdict,
  SessionItem,
} from "#/lib/mock-thread.ts";
import { hasChange, workspaceForSession } from "#/lib/mock-workspace.ts";
import { useViewer, withViewer } from "#/lib/viewer.ts";

type ToolCall = Extract<SessionItem, { type: "tool-call" }>;
type ToolResult = Extract<SessionItem, { type: "tool-result" }>;
type ReviewItem = Extract<SessionItem, { type: "review" }>;

type Block =
  | Exclude<SessionItem, ToolCall | ToolResult>
  | { call?: ToolCall; id: string; result?: ToolResult; type: "tool" };

const authorsById = new Map<string, Participant>(
  sessionAuthors.map((author) => [author.id, author])
);

/** `path` or `path:12-18`, as Read/Edit tool calls print them. */
const FILE_ARG = /^(?<path>[\w./-]+?)(?::(?<line>\d+(?:-\d+)?))?$/u;

/** Pair each tool call with the result that follows it. */
const toBlocks = (items: SessionItem[]): Block[] => {
  const blocks: Block[] = [];
  for (const item of items) {
    if (item.type === "tool-call") {
      blocks.push({ type: "tool", id: item.id, call: item });
    } else if (item.type === "tool-result") {
      const last = blocks.at(-1);
      if (last?.type === "tool" && !last.result) {
        last.result = item;
      } else {
        blocks.push({ type: "tool", id: item.id, result: item });
      }
    } else {
      blocks.push(item);
    }
  }
  return blocks;
};

const exitTone = (code: number | undefined) => {
  if (code === undefined) {
    return null;
  }
  return code === 0 ? "text-green" : "text-red";
};

/**
 * Where a file in the session's workspace opens: Changes when the session
 * changed it, otherwise Files. Undefined when there's no workspace or file.
 */
const workspaceTarget = (
  sessionId: string | undefined,
  path: string,
  line?: string
) => {
  const data = sessionId ? workspaceForSession(sessionId) : undefined;
  if (!(sessionId && data && path in data.files)) {
    return;
  }
  return {
    sessionId,
    search: {
      tab: hasChange(data, path) ? ("changes" as const) : ("files" as const),
      file: path,
      line,
    },
  };
};

/** A repo path that opens in the session workspace when it has one. */
export const WorkspaceFileLink = ({
  children,
  className,
  line,
  path,
  sessionId,
}: {
  children: ReactNode;
  className?: string;
  line?: string;
  path: string;
  sessionId: string | undefined;
}) => {
  const target = workspaceTarget(sessionId, path, line);
  if (!target) {
    return <span className={className}>{children}</span>;
  }
  return (
    <Link
      className={cn(
        "hover:text-foreground decoration-border-strong underline-offset-3 hover:underline",
        className
      )}
      params={{ sessionId: target.sessionId }}
      search={target.search}
      to="/sessions/$sessionId"
    >
      {children}
    </Link>
  );
};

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
        {call.command}
      </>
    );
  }
  return (
    <WorkspaceFileLink
      line={match.groups?.line}
      path={path}
      sessionId={sessionId}
    >
      {call.command}
    </WorkspaceFileLink>
  );
};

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
  return (
    <div className="bg-sunken overflow-hidden rounded-lg border font-mono text-xs">
      {call ? (
        <div className="flex items-baseline gap-2 px-3 py-2">
          <span className="text-fg-3 shrink-0">{call.tool}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <ToolCommand call={call} sessionId={sessionId} />
          </span>
        </div>
      ) : null}
      {result ? (
        <div className={cn("relative", call && "border-divider border-t")}>
          <pre
            className={cn(
              "text-fg-2 overflow-x-auto px-3 py-2 leading-[1.6] [overflow-wrap:anywhere] whitespace-pre-wrap",
              tone && "pr-14"
            )}
          >
            {result.output}
          </pre>
          {tone ? (
            <span className={cn("absolute top-2 right-3", tone)}>
              exit {result.exitCode}
            </span>
          ) : null}
        </div>
      ) : null}
      {call && !result && live ? (
        <p className="border-divider text-fg-3 flex items-center gap-2 border-t px-3 py-2">
          <span
            aria-hidden="true"
            className="bg-st-progress size-1.5 animate-pulse rounded-full"
          />
          running…
        </p>
      ) : null}
    </div>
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
                  className="text-fg-3 font-mono text-[11px]"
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

const TranscriptBlock = ({
  block,
  live,
  sessionId,
}: {
  block: Block;
  live: boolean;
  sessionId: string | undefined;
}) => {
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
    return (
      <p className="text-fg-2 flex gap-2 text-sm leading-[1.55] italic">
        <LightbulbIcon
          aria-hidden="true"
          className="text-fg-4 mt-[3px] size-3.5 shrink-0"
          strokeWidth={1.8}
        />
        <span>
          <span className="sr-only">Thought: </span>
          {block.text}
        </span>
      </p>
    );
  }
  const known = authorsById.get(block.authorId);
  const author = known && withViewer(known, viewer);
  if (block.type === "review") {
    return <ReviewBlock author={author} item={block} sessionId={sessionId} />;
  }
  return (
    <div className="flex gap-2.5">
      <ParticipantAvatar participant={author} size={22} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{author?.name ?? "Unknown"}</p>
        <p className="text-base leading-[1.55] [overflow-wrap:anywhere]">
          <MessageBody body={block.text} />
        </p>
      </div>
    </div>
  );
};

/** Thought / tool call + terminal output / message / review transcript of one session. */
export const SessionTranscript = ({
  className,
  items,
  label,
  live,
  sessionId,
}: {
  /** Overrides the list's padding (the workspace column is narrower). */
  className?: string;
  items: SessionItem[];
  label: string;
  /** Show an in-progress marker on a trailing tool call without output. */
  live: boolean;
  /** Links Read/Edit files and review comments into this session's workspace. */
  sessionId?: string;
}) => {
  const listRef = useRef<HTMLOListElement>(null);

  // Follow the transcript as new items arrive.
  useEffect(() => {
    if (items.length > 0) {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    }
  }, [items.length]);

  return (
    <ol
      aria-label={label}
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-6 pt-4 pb-6 max-sm:px-4",
        className
      )}
      ref={listRef}
    >
      {toBlocks(items).map((block) => (
        <li key={block.id}>
          <TranscriptBlock block={block} live={live} sessionId={sessionId} />
        </li>
      ))}
    </ol>
  );
};
