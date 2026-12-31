import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { cn } from "cn";
import type { ReactNode } from "react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { MessageParts } from "#/components/artifacts/message-parts.tsx";
import { AttachmentStrip } from "#/components/files/attachment-strip.tsx";
import { FilesScope } from "#/components/files/files-scope.tsx";
import { InlineMarkdown, Markdown } from "#/components/markdown.tsx";
import { PeekLink } from "#/components/team/peek/peek-link.tsx";
import { usePeekTarget } from "#/components/team/peek/use-peek-target.ts";
import { AgentOrb } from "#/components/thread/agent-orb.tsx";
import { AskCard } from "#/components/thread/ask-card.tsx";
import { useChatStyle } from "#/components/thread/chat-style.tsx";
import { CopyButton } from "#/components/thread/copy-button.tsx";
import { MessageAttachments } from "#/components/thread/message-attachments.tsx";
import { StreamingText } from "#/components/thread/streaming-text.tsx";
import {
  MessageMentionsScope,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { ThreadRefCards } from "#/components/thread/thread-refs.tsx";
import { useDraftText } from "#/components/thread/use-live-agents.ts";
import type {
  AgentParticipant,
  MessageActivity,
  Participant,
} from "#/lib/thread-types.ts";
import { formatClock } from "#/lib/threads.ts";
import type { DraftSlot } from "#/lib/timeline-rows.ts";

type ById = Map<string, Participant>;

const asAgent = (participant: Participant | undefined) =>
  participant && participant.kind !== "human" ? participant : undefined;

/** Lead, specialist (via the lead), lead worker, or specialist worker (via its owner). */
/**
 * The quiet tag after an author's name, in words: "Lead", "Team lead", or
 * the team an agent works in. No AI app or model here (the agent's own
 * page has those).
 */
const roleTag = (participant: Participant | undefined, byId: ById) => {
  const agent = asAgent(participant);
  if (!agent) {
    return null;
  }
  if (agent.kind === "orchestrator") {
    return agent.isLead ? "Lead" : "Team lead";
  }
  const owner = asAgent(byId.get(agent.orchestratorId));
  return owner && !owner.isLead ? owner.name : null;
};

const SENDING_HINT_DELAY_MS = 800;

/** "Sending…", but only once a send is slow enough to notice. */
const SendingHint = () => {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SENDING_HINT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return slow ? (
    <span className="text-fg-3 animate-in fade-in-0 text-xs" role="status">
      Sending…
    </span>
  ) : null;
};

/** An agent's name peeks its profile (team or agent role). */
const AgentAuthorName = ({ agent }: { agent: AgentParticipant }) => {
  const target = usePeekTarget(agent);
  if (!target) {
    return <span className="text-sm font-semibold">{agent.name}</span>;
  }
  return (
    <PeekLink
      className="rounded-sm text-sm font-semibold underline-offset-3 outline-none hover:underline focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      peek={target}
    >
      {agent.name}
    </PeekLink>
  );
};

/** A person's name is plain text; an agent's peeks it. */
const AuthorName = ({ author }: { author: Participant | undefined }) => {
  if (author && author.kind !== "human") {
    return <AgentAuthorName agent={author} />;
  }
  return (
    <span className="text-sm font-semibold">{author?.name ?? "Unknown"}</span>
  );
};

/**
 * Avatar column + name/time header, the shared shape of every authored item.
 * An item that continues the one above it (`continued`) has neither: its time
 * shows in the avatar's place on hover.
 */
export const Authored = ({
  author,
  at,
  aside,
  avatar,
  byId,
  continued = false,
  label,
  pending = false,
  children,
}: {
  /** A control over the top right corner. */
  aside?: ReactNode;
  at: string;
  author: Participant | undefined;
  /** Stands in for the author's avatar (a streaming reply's orb). */
  avatar?: ReactNode;
  byId: ById;
  children: ReactNode;
  /** The same author's message sits right above. */
  continued?: boolean;
  label?: string;
  /** Optimistic: muted until the real activity replaces it. */
  pending?: boolean;
}) => {
  const chat = useChatStyle();
  const tag = chat ? null : roleTag(author, byId);
  return (
    <div
      className={cn(
        "group/copy flex gap-2.5 transition-opacity duration-150",
        continued ? "pb-2" : "pt-2.5 pb-2",
        pending && "opacity-70"
      )}
      data-copy-group
    >
      <div className="w-6 shrink-0 pt-px">
        {continued
          ? null
          : (avatar ?? <ParticipantAvatar participant={author} size={24} />)}
      </div>
      <div className="min-w-0 flex-1">
        {continued ? (
          <p className="sr-only">
            {author?.name ?? "Unknown"}, <time>{at}</time>
          </p>
        ) : (
          <p className="mb-0.5 flex flex-wrap items-baseline gap-x-1.5">
            <AuthorName author={author} />
            {tag ? (
              <span className="text-fg-3 text-xs max-sm:hidden">{tag}</span>
            ) : null}
            {label ? (
              <span className="text-fg-3 text-xs">
                · <InlineMarkdown text={label} />
              </span>
            ) : null}
            <time
              className={cn(
                "text-fg-3 text-xs tabular-nums",
                // A chat shows times on hover, like a chat app.
                chat &&
                  "group-data-hovered/copy:text-fg-3 text-transparent transition-colors duration-140"
              )}
            >
              {at}
            </time>
          </p>
        )}
        {children}
      </div>
      {aside}
      {pending ? <SendingHint /> : null}
    </div>
  );
};

const MESSAGE_TEXT = "text-base leading-[1.55] [overflow-wrap:anywhere]";

/**
 * A reply being written, and then the message it became, in one element from
 * start to end: its text runs on to the end and the finished message takes
 * over in place. Screen readers get the finished message only.
 */
const StreamedBody = ({
  agentId,
  body,
  onSettled,
  threadId,
}: {
  agentId: string;
  /** The posted message's text, once it has landed. */
  body: string | undefined;
  onSettled: () => void;
  threadId: Id<"threads"> | undefined;
}) => {
  const draft = useDraftText(threadId, agentId);
  const latest = useRef("");
  if (draft !== undefined) {
    latest.current = draft;
  }
  return (
    <div aria-hidden={body === undefined || undefined}>
      <StreamingText
        className={MESSAGE_TEXT}
        ended={body !== undefined}
        onSettled={onSettled}
        text={body ?? latest.current}
      />
    </div>
  );
};

interface MessageRowProps {
  byId: ById;
  continued: boolean;
  /** The message; absent while it is still being written. */
  item?: MessageActivity;
  /** Set when the row began as a reply streaming in. */
  slot?: DraftSlot;
  threadId?: Id<"threads">;
}

const QA_PAIR = /^Q: /gmu;

/**
 * A person's answers to a form: the form's card above already shows them,
 * so the reply itself is one quiet line (its full text is what the agent
 * read; Copy keeps it).
 */
const FormReplyLine = ({ item }: { item: MessageActivity }) => {
  const count = item.body.match(QA_PAIR)?.length ?? 0;
  return (
    <p className="text-fg-3 flex items-center gap-1.5 text-sm" data-form-reply>
      <span aria-hidden="true" className="bg-fg-4 size-1.5 rounded-full" />
      Sent {count === 1 ? "1 answer" : `${count} answers`} to the questions
      above
    </p>
  );
};

/** The viewer's own message in a chat: a bubble on the right, like a chat app. */
export const ChatBubble = ({ item }: { item: MessageActivity }) =>
  item.answersAskId ? (
    <div className="flex justify-end pt-2 pb-1">
      <FormReplyLine item={item} />
    </div>
  ) : (
    <PlainChatBubble item={item} />
  );

const PlainChatBubble = ({ item }: { item: MessageActivity }) => (
  <div
    className={cn(
      "group/copy flex flex-col items-end pt-3 pb-1.5 transition-opacity duration-150",
      item.pending && "opacity-70"
    )}
    data-copy-group
  >
    <p className="sr-only">
      You, <time>{item.at}</time>
    </p>
    <div className="bg-surface-2 text-foreground max-w-[85%] rounded-2xl rounded-br-md px-4 py-2.5">
      <MessageMentionsScope mentions={item.mentions}>
        <Markdown className={MESSAGE_TEXT} text={item.body} />
      </MessageMentionsScope>
      {item.pending ? null : <MessageAttachments activityId={item.id} />}
    </div>
    <div className="mt-0.5 flex h-6 items-center gap-1 opacity-0 transition-opacity duration-140 group-hover/copy:opacity-100 focus-within:opacity-100">
      <time className="text-fg-3 text-xs tabular-nums">{item.at}</time>
      {item.pending ? (
        <SendingHint />
      ) : (
        <CopyButton label="Copy message" text={item.body} />
      )}
    </div>
  </div>
);

/** Under a posted message: task cards, uploaded files, presented files. */
const MessageExtras = ({
  chat,
  item,
  streaming,
  threadId,
}: {
  chat: boolean;
  item: MessageActivity;
  /** Its text is still running on: files show once it has settled. */
  streaming: boolean;
  threadId: Id<"threads"> | undefined;
}) => (
  <>
    {/* A chat shows each task's card once, under the reply that started it
        (chat-conversation.tsx): mentions stay links. */}
    {chat ? null : <ThreadRefCards text={item.body} />}
    <MessageAttachments activityId={item.id} />
    {streaming ? null : <AttachmentStrip files={item.attachments} />}
    {streaming ? null : (
      <MessageParts
        activityId={item.id}
        artifacts={item.artifacts}
        blocks={item.blocks}
        chat={chat}
        threadId={threadId}
      />
    )}
  </>
);

/** The text: running on while it streams, an ask's card, or plain markdown. */
const MessageBody = ({
  authorId,
  byId,
  item,
  onSettled,
  streaming,
  threadId,
}: {
  authorId: string;
  byId: ById;
  item: MessageActivity | undefined;
  onSettled: () => void;
  streaming: boolean;
  threadId: Id<"threads"> | undefined;
}) => {
  if (streaming) {
    return (
      <StreamedBody
        agentId={authorId}
        body={item?.body}
        onSettled={onSettled}
        threadId={threadId}
      />
    );
  }
  if (item?.answersAskId) {
    return <FormReplyLine item={item} />;
  }
  if (item?.ask) {
    return (
      <AskCard
        ask={item.ask}
        body={item.body}
        byId={byId}
        threadId={threadId}
      />
    );
  }
  return <Markdown className={MESSAGE_TEXT} text={item?.body ?? ""} />;
};

/** One message, or the reply that is about to be one. */
export const MessageRow = memo(
  ({ byId, continued, item, slot, threadId }: MessageRowProps) => {
    const chat = useChatStyle();
    const [streaming, setStreaming] = useState(slot !== undefined);
    const onSettled = useCallback(() => setStreaming(false), []);
    const authorId = item?.authorId ?? slot?.agentId ?? "";
    const author = byId.get(authorId);
    const agent = asAgent(author);
    if (chat && item && item.authorId === chat.viewerId) {
      return <ChatBubble item={item} />;
    }
    const settled = item !== undefined && !(item.pending || streaming);
    return (
      <Authored
        aside={
          settled && !chat ? (
            // Pulled over the text by a margin: hundreds of positioned rows
            // would each be a layer to walk on every repaint.
            <CopyButton
              className="-mt-1 -ml-[34px] shrink-0"
              label="Copy message"
              text={item.body}
            />
          ) : null
        }
        at={item?.at ?? formatClock(slot?.startedAt ?? Date.now())}
        author={author}
        avatar={
          streaming && agent ? (
            <AgentOrb agent={agent} mode="composing" />
          ) : undefined
        }
        byId={byId}
        continued={continued}
        pending={item?.pending}
      >
        <FilesScope files={item?.attachments}>
          <MessageMentionsScope mentions={item?.mentions}>
            <MessageBody
              authorId={authorId}
              byId={byId}
              item={item}
              onSettled={onSettled}
              streaming={streaming}
              threadId={threadId}
            />
          </MessageMentionsScope>
          {item && !item.pending ? (
            <MessageExtras
              chat={chat !== null}
              item={item}
              streaming={streaming}
              threadId={threadId}
            />
          ) : null}
        </FilesScope>
        {settled && chat ? (
          <div className="-ml-1 flex h-7 items-center gap-0.5">
            <CopyButton label="Copy message" text={item.body} />
          </div>
        ) : null}
      </Authored>
    );
  }
);
MessageRow.displayName = "MessageRow";
