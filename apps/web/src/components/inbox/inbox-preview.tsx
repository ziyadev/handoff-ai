import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import {
  ArchiveIcon,
  ComputerTerminal01Icon,
  GitPullRequestIcon,
  LinkSquare02Icon,
  Mail01Icon,
  PlugSocketIcon,
  RepeatIcon,
  Unarchive03Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { ApprovalSummary } from "#/components/approvals/approval-summary.tsx";
import { AskFormDialogButton } from "#/components/ask/ask-form-dock.tsx";
import { StateBadge } from "#/components/inbox/inbox-row.tsx";
import type { InboxController } from "#/components/inbox/use-inbox.ts";
import { InlineMarkdown } from "#/components/markdown.tsx";
import { ApprovalActions } from "#/components/thread/approval-actions.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import {
  MessageBody,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { plainApproval } from "#/lib/approval-summary.ts";
import {
  blockBadge,
  blockTitle,
  isHarnessBlockCode,
  useTickUntil,
} from "#/lib/harness-blocks.ts";
import type { InboxView } from "#/lib/inbox.ts";
import {
  actionText,
  actorParticipant,
  isThreadItem,
  routineLinkOf,
  subjectOf,
  threadLinkOf,
} from "#/lib/inbox.ts";
import { useNow } from "#/lib/signals.ts";
import { formatAgoAt, harnessName, threadParam } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

type Detail<K extends NonNullable<InboxView["detail"]>["kind"]> = Extract<
  NonNullable<InboxView["detail"]>,
  { kind: K }
>;

const IS_MAC =
  typeof navigator !== "undefined" && /Mac/u.test(navigator.userAgent);
/** The send shortcut in the platform's own words. */
const SEND_HINT = IS_MAC ? "⌘↵ to send" : "Ctrl+Enter to send";

const checksBadge = {
  passing: { label: "Checks passing", variant: "green" },
  running: { label: "Checks running", variant: "amber" },
  failing: { label: "Checks failing", variant: "red" },
} as const;

const prStateLabel = {
  draft: "Draft",
  open: "Open",
  merged: "Merged",
  closed: "Closed",
} as const;

interface BodyProps<D> {
  detail: D;
  inbox: InboxController;
  item: InboxView;
}

/** Whether the viewer may answer "Always allow": the thread's timeline knows. */
const useCanAlways = (item: InboxView, pending: boolean): boolean => {
  const { data } = useQuery(
    convexQuery(
      api.threads.timeline,
      pending && item.thread ? { threadId: item.thread._id } : "skip"
    )
  );
  return (
    data?.some(
      (row) =>
        row._id === item.activityId && row.type === "approval" && row.canAlways
    ) ?? false
  );
};

const ApprovalBody = ({
  item,
  detail,
}: Omit<BodyProps<Detail<"approval">>, "inbox">) => {
  const now = useNow();
  const pending = detail.state === "pending";
  const canAlways = useCanAlways(item, pending);
  const plain = useMemo(
    () =>
      plainApproval({
        question: detail.question,
        detail: detail.detail,
        purpose: detail.purpose,
        change: detail.rawChange,
      }),
    [detail]
  );

  return (
    <>
      <ApprovalSummary authorName={item.actor.name} plain={plain} size="page" />
      {pending && item.activityId ? (
        <ApprovalActions
          approvalId={item.activityId}
          canAlways={canAlways}
          change={detail.change}
          destructive={plain.destructive}
          edit={plain.edit}
          no={plain.no}
          size="default"
          yes={plain.yes}
        />
      ) : (
        <div className="flex items-center gap-2 text-sm">
          <StateBadge item={item} />
          {detail.resolvedByName ? (
            <span className="text-fg-3">
              by {detail.resolvedByName}
              {detail.resolvedAt === undefined
                ? null
                : `, ${formatAgoAt(detail.resolvedAt, now)}`}
            </span>
          ) : null}
        </div>
      )}
    </>
  );
};

const MentionBody = ({
  children,
  item,
  detail,
  inbox,
}: BodyProps<Detail<"mention">> & { children?: ReactNode }) => {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const { reply } = inbox;

  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setDraft(event.target.value),
    []
  );
  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || sending) {
      return;
    }
    setSending(true);
    const sent = await reply(item, text);
    setSending(false);
    if (sent) {
      setDraft("");
    }
  }, [draft, item, reply, sending]);
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      send();
    },
    [send]
  );
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        send();
      }
    },
    [send]
  );

  return (
    <>
      <p className="text-base leading-[1.6] whitespace-pre-wrap">
        <MessageBody body={detail.body} />
      </p>
      {children}
      <form
        className="border-border-strong focus-within:border-ring rounded-lg border px-2.5 py-2 transition-[border-color,box-shadow] focus-within:shadow-[0_0_0_3px_var(--brand-soft)]"
        onSubmit={submit}
      >
        <textarea
          aria-label={`Reply in ${subjectOf(item).key}`}
          className="placeholder:text-fg-3 min-h-12 w-full resize-none bg-transparent text-base leading-[1.55] outline-none"
          onChange={change}
          onKeyDown={keyDown}
          placeholder={`Reply in ${subjectOf(item).key}…`}
          value={draft}
        />
        <div className="flex items-center justify-end gap-2">
          <span className="text-fg-3 text-xs max-sm:hidden">{SEND_HINT}</span>
          <Button disabled={!draft.trim() || sending} size="sm" type="submit">
            Send
          </Button>
        </div>
      </form>
    </>
  );
};

const ChoiceButton = ({
  choice,
  index,
  onPick,
}: {
  choice: string;
  index: number;
  onPick: (choice: string) => void;
}) => {
  const pick = useCallback(() => onPick(choice), [choice, onPick]);
  return (
    <Button
      onClick={pick}
      size="sm"
      variant={index === 0 ? "default" : "secondary"}
    >
      {choice}
      <Kbd className="ml-0.5">{index + 1}</Kbd>
    </Button>
  );
};

/** An open ask's quick replies (1, 2… pick them from the list too). */
const RequestChoices = ({
  choices,
  inbox,
  item,
}: {
  choices: readonly string[];
  inbox: InboxController;
  item: InboxView;
}) => {
  const { reply } = inbox;
  const pick = useCallback(
    (choice: string) => {
      reply(item, choice).catch(() => undefined);
    },
    [item, reply]
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-fg-3 text-xs">Answer in one click:</span>
      {choices.map((choice, index) => (
        <ChoiceButton
          choice={choice}
          index={index}
          key={choice}
          onPick={pick}
        />
      ))}
    </div>
  );
};

const ReviewBody = ({ detail }: { detail: Detail<"review"> }) => {
  const checks = checksBadge[detail.checks.state];
  return (
    <>
      <div className="flex items-start gap-2">
        <Icon
          aria-hidden="true"
          className="text-green mt-1 size-4 shrink-0"
          icon={GitPullRequestIcon}
        />
        <p className="text-md font-semibold tracking-[-0.01em]">
          <InlineMarkdown text={detail.title} />
        </p>
      </div>
      <div className="text-fg-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <Badge>
          {prStateLabel[detail.state]} · #{detail.number}
        </Badge>
        <span className="max-w-full truncate font-mono text-[12px]">
          {detail.branch}
        </span>
        <span className="tabular-nums">
          <span className="text-green">+{detail.additions}</span>{" "}
          <span className="text-red">−{detail.deletions}</span> · {detail.files}{" "}
          files
        </span>
        {detail.checks.total > 0 ? (
          <Badge variant={checks.variant}>
            {checks.label} {detail.checks.done}/{detail.checks.total}
          </Badge>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button asChild>
          <a href={detail.url} rel="noopener noreferrer" target="_blank">
            <Icon icon={LinkSquare02Icon} />
            Review on GitHub
          </a>
        </Button>
      </div>
    </>
  );
};

const FailureBody = ({
  item,
  detail,
}: {
  detail: Detail<"failure">;
  item: InboxView;
}) => (
  <>
    <div className="flex items-start gap-2">
      {item.resolvedAt === undefined ? (
        <Badge variant="red">Failed</Badge>
      ) : (
        <StateBadge item={item} />
      )}
      <p className="text-base font-medium">{detail.reason}</p>
    </div>
    {detail.tail ? (
      <pre className="bg-sunken text-fg-2 max-h-64 overflow-auto rounded-lg border p-3 font-mono text-xs leading-[1.6] whitespace-pre-wrap">
        {detail.tail}
      </pre>
    ) : null}
    {detail.sessionAgentKey && item.thread ? (
      <div className="flex flex-wrap gap-1.5">
        <Button asChild variant="secondary">
          <Link
            params={{ threadId: threadParam(item.thread.key) }}
            search={{ session: detail.sessionAgentKey, run: item.sessionId }}
            to="/threads/$threadId"
          >
            <Icon icon={ComputerTerminal01Icon} />
            Open session
          </Link>
        </Button>
      </div>
    ) : null}
  </>
);

const AssignmentBody = ({
  item,
  detail,
}: {
  detail: Detail<"assignment">;
  item: InboxView;
}) => (
  <>
    <p className="text-md font-semibold tracking-[-0.01em]">
      <InlineMarkdown text={item.title} />
    </p>
    {item.preview ? (
      <p className="text-fg-2 text-base leading-[1.55]">
        <InlineMarkdown text={item.preview} />
      </p>
    ) : null}
    {detail.current ? null : (
      <p className="text-fg-3 text-sm">This task has since been reassigned.</p>
    )}
  </>
);

/** What the viewer can do about an open row when no button does it. */
const connectionHint = (input: {
  canManage: boolean;
  /** "connect Claude Code" */
  fix: string;
  limited: boolean;
  resetsAt: number | undefined;
}): string | null => {
  if (input.limited) {
    return input.resetsAt === undefined ? "Try again later." : null;
  }
  return input.canManage ? null : `Ask an admin to ${input.fix}.`;
};

const ConnectionBody = ({
  item,
  detail,
}: {
  detail: Detail<"connection">;
  item: InboxView;
}) => {
  const canManage = useCan("harness:manage");
  const code = isHarnessBlockCode(detail.errorCode)
    ? detail.errorCode
    : "needs_connection";
  const limited = code === "usage_limit";
  const resetsAt = limited ? detail.resetsAt : undefined;
  const now = useTickUntil(resetsAt);
  const harness = harnessName(detail.harnessId);
  const open = item.resolvedAt === undefined;
  const canFix = open && !limited;
  const verb = code === "needs_reconnect" ? "Reconnect" : "Connect";
  const title = blockTitle({ code, harness, now, resetsAt });
  const hint = open
    ? connectionHint({
        canManage,
        fix: `${verb.toLowerCase()} ${harness}`,
        limited,
        resetsAt,
      })
    : null;
  return (
    <>
      <div className="flex items-start gap-2">
        {open ? (
          <Badge variant={limited ? "amber" : "brand"}>
            {blockBadge[code]}
          </Badge>
        ) : (
          <Badge>Resolved</Badge>
        )}
        <p className="text-base font-medium">{title}</p>
      </div>
      {detail.reason ? (
        <p className="text-fg-2 text-base leading-[1.55]">{detail.reason}</p>
      ) : null}
      {hint ? <p className="text-fg-3 text-sm">{hint}</p> : null}
      {canManage ? (
        <div className="flex flex-wrap gap-1.5">
          <Button asChild variant={canFix ? "default" : "secondary"}>
            <Link
              search={{
                connect: canFix || undefined,
                harness: detail.harnessId,
              }}
              to="/settings/connections"
            >
              <Icon icon={PlugSocketIcon} />
              {canFix ? `${verb} ${harness}` : "Open connection"}
            </Link>
          </Button>
        </div>
      ) : null}
    </>
  );
};

/** The routine's state now, under a `routine` row. */
const routineBadge = (
  item: InboxView,
  detail: Detail<"routine">
): { label: string; variant: "red" | "amber" | "default" } => {
  if (detail.status === null) {
    return { label: "Removed", variant: "default" };
  }
  if (item.resolvedAt !== undefined || detail.status === "active") {
    return { label: "Running again", variant: "default" };
  }
  return detail.status === "error"
    ? { label: "Stopped", variant: "red" }
    : { label: "Paused", variant: "amber" };
};

const RoutineBody = ({
  item,
  detail,
}: {
  detail: Detail<"routine">;
  item: InboxView;
}) => {
  const badge = routineBadge(item, detail);
  return (
    <>
      <div className="flex items-start gap-2">
        <Badge variant={badge.variant}>{badge.label}</Badge>
        <p className="text-base font-medium">
          <InlineMarkdown text={item.title} />
        </p>
      </div>
      {item.preview ? (
        <p className="text-fg-2 text-base leading-[1.55]">
          <InlineMarkdown text={item.preview} />
        </p>
      ) : null}
      {item.routine && detail.status !== null ? (
        <div className="flex flex-wrap gap-1.5">
          <Button asChild>
            <Link {...routineLinkOf(item.routine._id)}>
              <Icon icon={RepeatIcon} />
              Open routine
            </Link>
          </Button>
        </div>
      ) : null}
    </>
  );
};

/** The row's own text, when its timeline entry is gone. */
const FallbackBody = ({ item }: { item: InboxView }) => (
  <>
    <p className="text-md font-semibold tracking-[-0.01em]">
      <InlineMarkdown text={item.title} />
    </p>
    {item.preview ? (
      <p className="text-fg-2 text-base leading-[1.55]">
        <InlineMarkdown text={item.preview} />
      </p>
    ) : null}
  </>
);

const KindBody = ({
  item,
  inbox,
}: {
  inbox: InboxController;
  item: InboxView;
}) => {
  const { detail } = item;
  switch (detail?.kind) {
    case "approval":
      return <ApprovalBody detail={detail} item={item} />;
    case "mention":
      return (
        <MentionBody detail={detail} inbox={inbox} item={item} key={item._id} />
      );
    case "review":
      return <ReviewBody detail={detail} />;
    case "request":
      // An agent waiting for the viewer's input: a quick reply or a reply in
      // the thread answers it.
      return detail.open ? (
        <MentionBody
          detail={{ kind: "mention", body: detail.intro ?? detail.question }}
          inbox={inbox}
          item={item}
          key={item._id}
        >
          {detail.questions && item.thread ? (
            <AskFormDialogButton
              activityId={detail.activityId}
              authorName={item.actor.name}
              intro={detail.intro}
              questions={detail.questions}
              threadId={item.thread._id}
            />
          ) : null}
          {detail.choices ? (
            <RequestChoices
              choices={detail.choices}
              inbox={inbox}
              item={item}
            />
          ) : null}
        </MentionBody>
      ) : (
        <FallbackBody item={item} />
      );
    case "failure":
      return <FailureBody detail={detail} item={item} />;
    case "assignment":
      return <AssignmentBody detail={detail} item={item} />;
    case "connection":
      return <ConnectionBody detail={detail} item={item} />;
    case "routine":
      return <RoutineBody detail={detail} item={item} />;
    default:
      return <FallbackBody item={item} />;
  }
};

const SUBJECT_LINK_CLASS =
  "text-fg-2 hover:text-foreground flex min-w-0 items-center gap-2 text-sm";

/** The thread (key + title) or routine the row is about, as a link. */
const SubjectLink = ({ item }: { item: InboxView }) => {
  const subject = subjectOf(item);
  // An approval's heading shows the task by its title only (no HND key).
  const showKey = item.detail?.kind !== "approval";
  const label = (
    <>
      {showKey ? (
        <span className="text-fg-3 shrink-0 font-mono text-[12px]">
          {subject.key}
        </span>
      ) : null}
      <span className="truncate">{subject.title}</span>
    </>
  );
  if (isThreadItem(item)) {
    const link = threadLinkOf(item);
    return (
      <ThreadLink
        className={SUBJECT_LINK_CLASS}
        hash={link.hash}
        threadId={link.params.threadId}
      >
        {label}
      </ThreadLink>
    );
  }
  if (!item.routine) {
    return <span className={SUBJECT_LINK_CLASS}>{label}</span>;
  }
  return (
    <Link className={SUBJECT_LINK_CLASS} {...routineLinkOf(item.routine._id)}>
      {label}
    </Link>
  );
};

/** "Open thread" / "Open routine" in the preview header. */
const OpenSubjectButton = ({ item }: { item: InboxView }) => {
  if (isThreadItem(item)) {
    const link = threadLinkOf(item);
    return (
      <Button asChild size="sm" variant="secondary">
        <ThreadLink hash={link.hash} threadId={link.params.threadId}>
          Open task
        </ThreadLink>
      </Button>
    );
  }
  if (!item.routine) {
    return null;
  }
  return (
    <Button asChild size="sm" variant="secondary">
      <Link {...routineLinkOf(item.routine._id)}>Open routine</Link>
    </Button>
  );
};

/** Right pane on desktop, inline under the selected row on phones. */
export const InboxPreview = ({
  item,
  inbox,
}: {
  inbox: InboxController;
  item: InboxView;
}) => {
  const now = useNow();
  const { markUnread, archive, unarchive } = inbox;
  const unread = useCallback(() => markUnread(item), [item, markUnread]);
  const toggleArchive = useCallback(
    () => (item.archivedAt === undefined ? archive(item) : unarchive(item)),
    [archive, item, unarchive]
  );
  const archived = item.archivedAt !== undefined;

  return (
    <article className="animate-rise-in flex flex-col gap-3.5">
      <header className="flex flex-wrap items-center gap-2">
        <SubjectLink item={item} />
        <div className="ml-auto flex gap-1">
          {archived ? null : (
            <Button
              aria-label="Mark as unread"
              onClick={unread}
              size="icon-sm"
              title="Mark as unread"
              variant="ghost"
            >
              <Icon icon={Mail01Icon} />
            </Button>
          )}
          <Button
            aria-label={archived ? "Move back to inbox" : "Archive"}
            onClick={toggleArchive}
            size="icon-sm"
            title={archived ? "Move back to inbox" : "Archive"}
            variant="ghost"
          >
            {archived ? (
              <Icon icon={Unarchive03Icon} />
            ) : (
              <Icon icon={ArchiveIcon} />
            )}
          </Button>
          <OpenSubjectButton item={item} />
        </div>
      </header>
      <div className="flex items-center gap-2.5">
        <ParticipantAvatar
          participant={actorParticipant(item.actor)}
          size={26}
        />
        <p className="text-sm">
          <span className="font-medium">{item.actor.name}</span>{" "}
          <span className="text-fg-2">{actionText(item)}</span>
          <span className="text-fg-3">
            {" "}
            · {formatAgoAt(item.createdAt, now)}
          </span>
        </p>
      </div>
      <KindBody inbox={inbox} item={item} />
    </article>
  );
};
