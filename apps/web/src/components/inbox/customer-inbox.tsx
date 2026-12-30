import { api } from "@handoff/backend/convex/_generated/api";
import { BubbleChatIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { MouseEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type {
  ConversationId,
  CustomerConversation,
  CustomerConversationDetail,
  CustomerDraft,
} from "#/lib/customer-inbox.ts";
import {
  customerConversationQuery,
  customerConversationsQuery,
  draftStatusLine,
  PROVIDER_ICON,
  PROVIDER_LABEL,
  waitingDraft,
} from "#/lib/customer-inbox.ts";
import { useNow } from "#/lib/signals.ts";
import { formatAgoAt, threadErrorMessage, threadParam } from "#/lib/threads.ts";

// Inbox > Customers (docs/inbox-connectors.md): conversations from the
// workspace's Gmail, WhatsApp Business and Instagram accounts, and the
// replies agents drafted. Approving here answers the same approval as the
// task's card; the backend sends that exact reply, once.

const ConversationRow = ({
  conversation,
  onSelect,
  selected,
}: {
  conversation: CustomerConversation;
  onSelect: (id: ConversationId) => void;
  selected: boolean;
}) => {
  const now = useNow();
  const select = useCallback(
    (_event: MouseEvent<HTMLButtonElement>) => onSelect(conversation.id),
    [conversation.id, onSelect]
  );
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className={cn(
        "hover:bg-surface-2 focus-visible:outline-ring flex w-full items-start gap-3 px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2",
        selected && "bg-surface-2"
      )}
      data-conversation={conversation.id}
      onClick={select}
      type="button"
    >
      <span className="bg-surface-2 text-fg-2 mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border">
        <Icon icon={PROVIDER_ICON[conversation.provider]} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-base",
              conversation.unread > 0 ? "font-semibold" : "font-medium"
            )}
          >
            {conversation.contact.name}
          </span>
          <span className="text-fg-3 shrink-0 text-xs tabular-nums">
            {formatAgoAt(conversation.lastMessageAt, now)}
          </span>
        </span>
        {conversation.subject ? (
          <span className="truncate text-sm">{conversation.subject}</span>
        ) : null}
        <span className="text-fg-3 truncate text-sm">
          {conversation.preview}
        </span>
        {conversation.awaitingApproval ? (
          <Badge className="mt-1" variant="amber">
            Reply waiting for your OK
          </Badge>
        ) : null}
      </span>
    </button>
  );
};

const RowsSkeleton = () => (
  <div className="flex flex-col gap-3 p-3.5">
    <Skeleton className="h-14 w-full" />
    <Skeleton className="h-14 w-full" />
    <Skeleton className="h-14 w-full" />
  </div>
);

const Message = ({
  message,
  provider,
}: {
  message: CustomerConversationDetail["messages"][number];
  provider: string;
}) => {
  const ours = message.direction === "out";
  return (
    <li
      className={cn("flex flex-col gap-1", ours ? "items-end" : "items-start")}
    >
      <span className="text-fg-3 text-xs">
        {ours ? `You, on ${provider}` : message.from.name}
      </span>
      <p
        className={cn(
          "max-w-[min(520px,90%)] rounded-xl border px-3 py-2 text-sm whitespace-pre-wrap",
          ours ? "bg-surface-2" : "bg-card"
        )}
      >
        {message.text}
      </p>
    </li>
  );
};

const WaitingDraft = ({
  draft,
  name,
  provider,
}: {
  draft: CustomerDraft;
  name: string;
  provider: string;
}) => {
  const resolve = useMutation(api.threads.resolveApproval);
  const [pending, setPending] = useState(false);
  const answer = useCallback(
    async (yes: boolean) => {
      if (!draft.approvalId) {
        return;
      }
      setPending(true);
      try {
        await resolve({ activityId: draft.approvalId, approve: yes });
        toast.success(yes ? `Sending to ${name}` : "Not sent");
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't save your answer."));
      } finally {
        setPending(false);
      }
    },
    [draft.approvalId, name, resolve]
  );
  const approve = useCallback(() => {
    answer(true).catch(() => undefined);
  }, [answer]);
  const deny = useCallback(() => {
    answer(false).catch(() => undefined);
  }, [answer]);
  return (
    <section
      aria-label="Reply waiting for your OK"
      className="bg-card rounded-xl border p-4"
    >
      <p className="text-sm font-medium">
        An agent wrote this reply to {name} on {provider}. It's sent exactly as
        written once you approve it.
      </p>
      <p className="bg-surface-2 mt-3 rounded-lg border px-3 py-2 text-sm whitespace-pre-wrap">
        {draft.text}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          disabled={pending || !draft.approvalId}
          onClick={approve}
          size="sm"
        >
          Approve and send
        </Button>
        <Button
          disabled={pending || !draft.approvalId}
          onClick={deny}
          size="sm"
          variant="secondary"
        >
          Don't send
        </Button>
        <span className="text-fg-3 text-xs">
          To change it, tell the agent in its task.
        </span>
      </div>
    </section>
  );
};

const DraftHistory = ({ drafts }: { drafts: readonly CustomerDraft[] }) => {
  // A sent reply is already in the conversation; this lists the others.
  const past = drafts.filter(
    (draft) =>
      draft.status === "failed" ||
      draft.status === "denied" ||
      draft.status === "sending"
  );
  if (past.length === 0) {
    return null;
  }
  return (
    <ul aria-label="Earlier replies" className="flex flex-col gap-1.5">
      {past.map((draft) => (
        <li className="text-fg-3 flex gap-2 text-xs" key={draft.id}>
          <Badge variant={draft.status === "failed" ? "red" : "default"}>
            {draftStatusLine(draft)}
          </Badge>
          <span className="min-w-0 flex-1 truncate">
            {draft.error ?? draft.text}
          </span>
        </li>
      ))}
    </ul>
  );
};

const ConversationPane = ({ id }: { id: ConversationId }) => {
  const { data } = useQuery(customerConversationQuery(id));
  const markRead = useMutation(api.customerInbox.markRead);
  const askAgent = useMutation(api.customerInbox.askAgent);
  const unread = data?.conversation.unread ?? 0;
  useEffect(() => {
    if (unread > 0) {
      markRead({ conversationId: id }).catch(() => undefined);
    }
  }, [id, markRead, unread]);
  const ask = useCallback(() => {
    askAgent({ conversationId: id })
      .then(() => toast.success("Asked an agent to draft a reply"))
      .catch((error: unknown) =>
        toast.error(threadErrorMessage(error, "Couldn't ask an agent."))
      );
  }, [askAgent, id]);
  if (!data) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  const { conversation, drafts, messages, taskKey } = data;
  const provider = PROVIDER_LABEL[conversation.provider];
  const waiting = waitingDraft(drafts);
  return (
    <article className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">{conversation.contact.name}</h2>
          <p className="text-fg-3 text-sm">
            {conversation.contact.handle} · {provider}
          </p>
          {conversation.subject ? (
            <p className="mt-1 text-sm">{conversation.subject}</p>
          ) : null}
        </div>
        {taskKey ? (
          <Button asChild size="sm" variant="secondary">
            <Link
              params={{ threadId: threadParam(taskKey) }}
              to="/threads/$threadId"
            >
              Open task {taskKey}
            </Link>
          </Button>
        ) : null}
        {waiting ? null : (
          <Button onClick={ask} size="sm" variant="secondary">
            Ask an agent to reply
          </Button>
        )}
      </header>
      <ul aria-label="Messages" className="flex flex-col gap-3">
        {messages.map((message) => (
          <Message key={message.id} message={message} provider={provider} />
        ))}
      </ul>
      {waiting ? (
        <WaitingDraft
          draft={waiting}
          name={conversation.contact.name}
          provider={provider}
        />
      ) : null}
      <DraftHistory drafts={drafts} />
    </article>
  );
};

export const CustomerInbox = () => {
  const { data: conversations } = useQuery(customerConversationsQuery);
  const isPending = conversations === undefined;
  const [selected, setSelected] = useState<ConversationId | null>(null);
  const rows = conversations ?? [];
  const shown = rows.find((row) => row.id === selected) ?? rows[0];
  if (!isPending && rows.length === 0) {
    return (
      <div className="nav:min-h-0 nav:flex-1 flex flex-col items-center justify-center overflow-y-auto">
        <EmptyState
          description="When customers write to your connected Gmail, WhatsApp Business or Instagram, their messages and the replies agents draft show up here."
          icon={BubbleChatIcon}
          title="No customer messages yet"
        >
          <Button asChild size="sm" variant="secondary">
            <Link hash="customer-messages" to="/settings/connections">
              Connect an account
            </Link>
          </Button>
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="nav:grid nav:grid-cols-[minmax(0,380px)_minmax(0,1fr)] nav:min-h-0 nav:flex-1 max-nav:mx-4 max-nav:mt-3 max-nav:overflow-hidden max-nav:rounded-xl max-nav:border">
      <div className="nav:min-h-0 nav:overflow-y-auto nav:border-r bg-background scrollbar-none">
        {isPending ? (
          <RowsSkeleton />
        ) : (
          <ul aria-label="Customer conversations">
            {rows.map((row) => (
              <li
                className="border-divider border-t first:border-t-0"
                key={row.id}
              >
                <ConversationRow
                  conversation={row}
                  onSelect={setSelected}
                  selected={row.id === shown?.id}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="nav:min-h-0 max-nav:px-4 max-nav:py-4 overflow-y-auto px-8 py-6">
        {shown ? <ConversationPane id={shown.id} /> : null}
      </div>
    </div>
  );
};
