import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { AtIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { KeyboardEvent, MouseEvent, Ref } from "react";
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  ChatComposer,
  ComposerStrip,
} from "#/components/composer/chat-composer.tsx";
import {
  AttachButton,
  AttachmentChip,
  ComposerToolButton,
  ComposerTrayChip,
  keepFocus,
} from "#/components/composer/composer-frame.tsx";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import { formatTokens } from "#/components/composer/context-ring.tsx";
import {
  EntityMentionChip,
  EntityMentionIcon,
  useEntityMentionables,
} from "#/components/composer/entity-mentions.tsx";
import { useAttachments } from "#/components/composer/use-attachments.ts";
import { usePendingCaret } from "#/components/composer/use-pending-caret.ts";
import {
  AvatarWithPip,
  agentDisplay,
  agentPipTone,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { EntityMentionable } from "#/lib/entity-mentions.ts";
import {
  filterEntityMentionables,
  mentionedEntities,
  mentionsArg,
} from "#/lib/entity-mentions.ts";
import { recallThread, rememberThread } from "#/lib/thread-memory.ts";
import type {
  AgentParticipant,
  HumanParticipant,
  Participant,
} from "#/lib/thread-types.ts";
import { mentionedAgents } from "#/lib/thread-types.ts";
import { QUEUED_IN_BACKLOG, threadErrorMessage } from "#/lib/threads.ts";
import { useViewer } from "#/lib/viewer.ts";

// The partial `@handle` right before the caret, if any.
const MENTION_AT_CARET = /(?:^|\s)@(?<query>[\w-]*)$/u;
const ENDS_WITH_SPACE = /\s$/u;

interface MentionQuery {
  query: string;
  /** Index of the `@` in the text. */
  start: number;
}

const mentionAt = (text: string, caret: number): MentionQuery | null => {
  const match = MENTION_AT_CARET.exec(text.slice(0, caret));
  const query = match?.groups?.query;
  if (query === undefined) {
    return null;
  }
  return { query, start: caret - query.length - 1 };
};

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Removes every `@handle` token (and one following space) from the text. */
const withoutMention = (text: string, handle: string) =>
  text
    .replace(new RegExp(`(^|\\s)@${escapeRegExp(handle)}\\b ?`, "gu"), "$1")
    .trimStart();

const optionId = (listId: string, participant: Participant) =>
  `${listId}-${participant.id}`;

interface MentionOptionProps {
  active: boolean;
  id: string;
  onHover: (participant: Participant) => void;
  onPick: (participant: Participant) => void;
  participant: Participant;
}

const MentionOption = ({
  active,
  id,
  onHover,
  onPick,
  participant,
}: MentionOptionProps) => {
  const pick = useCallback(
    (event: MouseEvent) => {
      event.preventDefault();
      onPick(participant);
    },
    [onPick, participant]
  );
  const hover = useCallback(() => onHover(participant), [onHover, participant]);
  const isAgent = participant.kind !== "human";
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard selection is handled by the combobox textarea (aria-activedescendant)
    <div
      aria-selected={active}
      className={cn(
        "flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-base",
        active && "bg-surface-2"
      )}
      id={id}
      onClick={pick}
      onMouseDown={keepFocus}
      onMouseMove={hover}
      role="option"
      tabIndex={-1}
    >
      <AvatarWithPip
        className="[--pip-ring:var(--popover)]"
        tone={isAgent ? agentPipTone[participant.status] : undefined}
      >
        <ParticipantAvatar participant={participant} size={20} />
      </AvatarWithPip>
      <span className="truncate font-[450]">{participant.name}</span>
      <span className="text-fg-3 truncate font-mono text-[12px]">
        @{participant.handle}
      </span>
      {isAgent ? (
        <span className="sr-only">, {agentDisplay(participant).label}</span>
      ) : null}
    </div>
  );
};

interface MentionListProps {
  activeId: string | undefined;
  agents: AgentParticipant[];
  /** Apps to mention (lib/entity-mentions.ts), after the agents and people. */
  apps: EntityMentionable[];
  id: string;
  onHover: (participant: Participant) => void;
  onHoverApp: (item: EntityMentionable) => void;
  onPick: (participant: Participant) => void;
  onPickApp: (item: EntityMentionable) => void;
  people: HumanParticipant[];
}

const appOptionId = (listId: string, item: EntityMentionable) =>
  `${listId}-${item.type}-${item.id}`;

interface AppOptionProps {
  active: boolean;
  id: string;
  item: EntityMentionable;
  onHover: (item: EntityMentionable) => void;
  onPick: (item: EntityMentionable) => void;
}

const AppOption = ({ active, id, item, onHover, onPick }: AppOptionProps) => {
  const pick = useCallback(
    (event: MouseEvent) => {
      event.preventDefault();
      onPick(item);
    },
    [item, onPick]
  );
  const hover = useCallback(() => onHover(item), [item, onHover]);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard selection is handled by the combobox textarea (aria-activedescendant)
    <div
      aria-selected={active}
      className={cn(
        "flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-base",
        active && "bg-surface-2"
      )}
      id={id}
      onClick={pick}
      onMouseDown={keepFocus}
      onMouseMove={hover}
      role="option"
      tabIndex={-1}
    >
      <EntityMentionIcon item={item} size="sm" />
      <span className="truncate font-[450]">{item.label}</span>
      <span className="text-fg-3 truncate font-mono text-[12px]">
        @{item.handle}
      </span>
    </div>
  );
};

const AppGroup = ({
  activeId,
  apps,
  id,
  onHoverApp,
  onPickApp,
}: Pick<
  MentionListProps,
  "activeId" | "apps" | "id" | "onHoverApp" | "onPickApp"
>) =>
  apps.length > 0 ? (
    // biome-ignore lint/a11y/useSemanticElements: listbox option groups have no native element
    <div aria-label="Apps" role="group">
      <p
        aria-hidden="true"
        className="text-fg-3 text-2xs px-2 pt-2 pb-1 font-semibold tracking-[0.06em] uppercase"
      >
        Apps
      </p>
      {apps.map((item) => (
        <AppOption
          active={activeId === appOptionId(id, item)}
          id={appOptionId(id, item)}
          item={item}
          key={item.id}
          onHover={onHoverApp}
          onPick={onPickApp}
        />
      ))}
    </div>
  ) : null;

const MentionGroup = ({
  heading,
  items,
  ...rest
}: Pick<MentionListProps, "activeId" | "id" | "onHover" | "onPick"> & {
  heading: string;
  items: Participant[];
}) =>
  items.length > 0 ? (
    // biome-ignore lint/a11y/useSemanticElements: listbox option groups have no native element
    <div aria-label={heading} role="group">
      <p
        aria-hidden="true"
        className="text-fg-3 text-2xs px-2 pt-2 pb-1 font-semibold tracking-[0.06em] uppercase"
      >
        {heading}
      </p>
      {items.map((participant) => (
        <MentionOption
          active={rest.activeId === optionId(rest.id, participant)}
          id={optionId(rest.id, participant)}
          key={participant.id}
          onHover={rest.onHover}
          onPick={rest.onPick}
          participant={participant}
        />
      ))}
    </div>
  ) : null;

/** DESIGN.md 5.12 popover above the composer: agents, people, then apps. */
const MentionList = ({
  agents,
  apps,
  onHoverApp,
  onPickApp,
  people,
  ...rest
}: MentionListProps) => (
  <div
    aria-label="Mention someone or an app"
    className="bg-popover shadow-pop animate-pop-in absolute bottom-[calc(100%+6px)] left-1 z-20 max-h-[min(320px,50vh)] w-72 max-w-[calc(100%-8px)] overflow-y-auto rounded-xl p-1"
    id={rest.id}
    role="listbox"
  >
    <MentionGroup {...rest} heading="Agents" items={agents} />
    <MentionGroup {...rest} heading="People" items={people} />
    <AppGroup
      activeId={rest.activeId}
      apps={apps}
      id={rest.id}
      onHoverApp={onHoverApp}
      onPickApp={onPickApp}
    />
  </div>
);

const matchesQuery = (participant: Participant, needle: string) =>
  participant.handle.startsWith(needle) ||
  participant.name.toLowerCase().startsWith(needle);

interface TrayMentionChipProps {
  agent: AgentParticipant;
  onRemove: (agent: AgentParticipant) => void;
}

/** Recipient chip in the tray; removing it removes the mention. */
const TrayMentionChip = ({ agent, onRemove }: TrayMentionChipProps) => {
  const remove = useCallback(() => onRemove(agent), [agent, onRemove]);
  return (
    <ComposerTrayChip
      icon={<ParticipantAvatar participant={agent} size={14} />}
      label={agent.name}
      onRemove={remove}
      removeLabel={`Remove mention of ${agent.name}`}
    />
  );
};

interface RecipientsProps {
  mentioned: AgentParticipant[];
  onRemove: (agent: AgentParticipant) => void;
}

/**
 * Tray line: "To" then the @mentioned agents as removable chips. The lead
 * always receives the message, so it is not listed.
 */
const Recipients = ({ mentioned, onRemove }: RecipientsProps) => (
  <>
    <span className="text-fg-3 shrink-0">To</span>
    <ul
      aria-label="Recipients"
      className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden"
    >
      {mentioned.map((agent) => (
        <TrayMentionChip agent={agent} key={agent.id} onRemove={onRemove} />
      ))}
    </ul>
  </>
);

export interface ThreadComposerHandle {
  focus: () => void;
  /** Inserts `@handle ` at the caret and focuses the composer. */
  insertMention: (handle: string) => void;
}

interface ThreadComposerProps {
  agents: AgentParticipant[];
  /** Context-window usage for the ring; by default the lead's latest turn (threadId). */
  contextUsage?: ContextUsage;
  handle?: Ref<ThreadComposerHandle>;
  /** Escape left the composer; the caller moves focus on. */
  onLeave?: () => void;
  onPermissionModeChange?: (mode: PermissionMode | null) => void;
  /** Resolves false when the send failed, so the text can be restored. */
  onSend: (text: string) => Promise<boolean>;
  /** Called on each edit of the text (the caller throttles it). */
  onTyping?: () => void;
  /** The thread is parked in Backlog: Handoff answers in a planning-only chat and starts no work until asked. */
  parked?: boolean;
  /** Mentionable people (the viewer is left out). */
  people: HumanParticipant[];
  /** The thread's enforced permission mode; undefined while loading. */
  permissionMode?: PermissionMode;
  /** The lead's default mode. */
  permissionModeDefault?: PermissionMode;
  /** True when the mode was picked on this thread. */
  permissionModeOverridden?: boolean;
  /** The viewer's own message `back` steps from the latest (Up brings it back). */
  recallMessage?: (back: number) => string | undefined;
  /** Enables attachments and the lead's context ring. */
  threadId?: Id<"threads">;
}

/**
 * The lead works on this task: Stop shows in the composer (next to Send once
 * something is typed), and Esc in the composer stops it
 * (orchestratorStop.stopTurn).
 */
const useLeadStop = (threadId: Id<"threads"> | undefined) => {
  const { data: working = false } = useQuery(
    convexQuery(api.orchestratorStop.working, threadId ? { threadId } : "skip")
  );
  const stopTurn = useMutation(api.orchestratorStop.stopTurn);
  const stop = useCallback(() => {
    if (!threadId) {
      return;
    }
    stopTurn({ threadId }).catch((error: unknown) =>
      toast.error(threadErrorMessage(error, "Couldn't stop Handoff."))
    );
  }, [stopTurn, threadId]);
  // Stop stays up the whole time Handoff works, also with text typed.
  return { onStop: working ? stop : undefined, stop, working };
};

/** What the ring says once the lead's history reaches its budget. */
const HISTORY_NOTE =
  "Past this budget the oldest turns are summarized: the orchestrator keeps the summary and the recent turns. Its input also carries instructions, tools and the task state.";

/** The lead's context on its latest turn (orchestratorStats.contextUsage). */
const useLeadContextUsage = (
  threadId: Id<"threads"> | undefined
): ContextUsage | undefined => {
  const { data } = useQuery(
    convexQuery(
      api.orchestratorStats.contextUsage,
      threadId ? { threadId } : "skip"
    )
  );
  return useMemo(
    () =>
      data
        ? {
            breakdown: { conversation: 0, files: 0, system: 0 },
            // The last request by kind (contextBreakdown.ts), when measured.
            detail: data.breakdown ?? undefined,
            facts: [
              { label: "Messages kept", value: String(data.historyMessages) },
              {
                label: "Last turn input",
                value: `${formatTokens(data.inputTokens)} tokens`,
              },
            ],
            heading: "History",
            limit: data.historyBudget,
            model: data.modelLabel,
            note: HISTORY_NOTE,
            unit: "chars",
            used: data.historyChars,
          }
        : undefined,
    [data]
  );
};

/** Thread reply composer: the shared chat shell plus `@` mentions. */
export const ThreadComposer = ({
  agents,
  contextUsage,
  handle,
  onLeave,
  onPermissionModeChange,
  onSend,
  onTyping,
  people,
  permissionMode,
  permissionModeDefault,
  permissionModeOverridden,
  parked,
  recallMessage,
  threadId,
}: ThreadComposerProps) => {
  const { id: userId } = useViewer();
  const [text, setText] = useState(
    () => recallThread(userId, threadId).draft ?? ""
  );
  useEffect(() => {
    if ((recallThread(userId, threadId).draft ?? "") !== text) {
      rememberThread(userId, threadId, { draft: text || undefined });
    }
  }, [text, threadId, userId]);
  /** Which own message Up has brought back; null while writing a new one. */
  const recalled = useRef<number | null>(null);
  const files = useAttachments();
  const postWithFiles = useMutation(api.threads.sendMessage);
  const leadUsage = useLeadContextUsage(threadId);
  const leadStop = useLeadStop(threadId);
  const usage = contextUsage ?? leadUsage;
  const [sendingFiles, setSendingFiles] = useState(false);
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const mentionables = useEntityMentionables();

  const matches = useMemo(() => {
    if (!mention) {
      return { agents: [], people: [] };
    }
    const needle = mention.query.toLowerCase();
    return {
      agents: agents.filter((item) => matchesQuery(item, needle)),
      people: people.filter((item) => matchesQuery(item, needle)),
    };
  }, [agents, mention, people]);
  const options = useMemo<Participant[]>(
    () => [...matches.agents, ...matches.people],
    [matches]
  );
  const appMatches = useMemo(
    () =>
      mention ? filterEntityMentionables(mentionables, mention.query) : [],
    [mention, mentionables]
  );
  const total = options.length + appMatches.length;
  const open = total > 0;
  const activeAt = Math.min(activeIndex, total - 1);
  const active = options[activeAt];
  const activeApp = active ? undefined : appMatches[activeAt - options.length];
  let activeId: string | undefined;
  if (open && active) {
    activeId = optionId(listId, active);
  } else if (open && activeApp) {
    activeId = appOptionId(listId, activeApp);
  }
  // `@app`: chips in the header; the send carries each one.
  const mentionedApps = useMemo(
    () => mentionedEntities(text, mentionables),
    [mentionables, text]
  );
  const mentioned = useMemo(
    () => mentionedAgents(text, agents),
    [agents, text]
  );

  // Keep the highlighted option visible while arrowing through a long list.
  useEffect(() => {
    if (activeId) {
      document
        .querySelector(`#${CSS.escape(activeId)}`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [activeId]);

  /** Replaces `text[from, to)` with `insert`, then restores focus and caret. */
  const placeCaret = usePendingCaret(textareaRef);
  const splice = useCallback(
    (from: number, to: number, insert: string) => {
      const next = text.slice(0, from) + insert + text.slice(to);
      const caret = from + insert.length;
      setText(next);
      setMention(mentionAt(next, caret));
      setActiveIndex(0);
      placeCaret(next, caret);
    },
    [placeCaret, text]
  );

  const caretRange = useCallback(() => {
    const textarea = textareaRef.current;
    const focused = textarea !== null && document.activeElement === textarea;
    return focused
      ? [textarea.selectionStart, textarea.selectionEnd]
      : [text.length, text.length];
  }, [text.length]);

  /** Inserts `token` at the caret, with a space before it when needed. */
  const insertToken = useCallback(
    (token: string) => {
      const [from, to] = caretRange();
      const before = text.slice(0, from);
      const lead =
        before.length > 0 && !ENDS_WITH_SPACE.test(before) ? " " : "";
      splice(from, to, `${lead}${token}`);
    },
    [caretRange, splice, text]
  );

  const insertMention = useCallback(
    (mentionHandle: string) => insertToken(`@${mentionHandle} `),
    [insertToken]
  );
  const startMention = useCallback(() => insertToken("@"), [insertToken]);
  const focus = useCallback(() => textareaRef.current?.focus(), []);

  useImperativeHandle(handle, () => ({ focus, insertMention }), [
    focus,
    insertMention,
  ]);

  const onChange = useCallback(
    (value: string, caret: number) => {
      recalled.current = null;
      setText(value);
      setMention(mentionAt(value, caret));
      setActiveIndex(0);
      if (value.trim().length > 0) {
        onTyping?.();
      }
    },
    [onTyping]
  );

  const pick = useCallback(
    (participant: Participant) => {
      if (!mention) {
        return;
      }
      const end = mention.start + mention.query.length + 1;
      splice(mention.start, end, `@${participant.handle} `);
      setMention(null);
    },
    [mention, splice]
  );

  const hover = useCallback(
    (participant: Participant) => {
      const index = options.indexOf(participant);
      if (index >= 0) {
        setActiveIndex(index);
      }
    },
    [options]
  );

  const pickApp = useCallback(
    (item: EntityMentionable) => {
      if (!mention) {
        return;
      }
      const end = mention.start + mention.query.length + 1;
      splice(mention.start, end, `@${item.handle} `);
      setMention(null);
    },
    [mention, splice]
  );

  const hoverApp = useCallback(
    (item: EntityMentionable) => {
      const index = appMatches.indexOf(item);
      if (index >= 0) {
        setActiveIndex(options.length + index);
      }
    },
    [appMatches, options.length]
  );

  const removeApp = useCallback(
    (item: EntityMentionable) =>
      setText((current) => withoutMention(current, item.handle)),
    []
  );

  const removeMention = useCallback(
    (agent: AgentParticipant) =>
      setText((current) => withoutMention(current, agent.handle)),
    []
  );

  /** Text plus uploaded files: posted directly (no pending row), then cleared. */
  const sendWithFiles = useCallback(
    async (body: string) => {
      if (!threadId || sendingFiles) {
        return;
      }
      setSendingFiles(true);
      try {
        const { wokeOrchestrator } = await postWithFiles({
          threadId,
          body,
          attachmentIds: files.attachmentIds,
          ...mentionsArg(body, mentionables),
        });
        if (parked && !wokeOrchestrator) {
          toast(QUEUED_IN_BACKLOG);
        }
        setText("");
        setMention(null);
        files.clear();
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't send. Try again."));
      } finally {
        setSendingFiles(false);
      }
    },
    [files, mentionables, parked, postWithFiles, sendingFiles, threadId]
  );

  const send = useCallback(async () => {
    const body = text.trim();
    if (files.attachments.length > 0) {
      await sendWithFiles(body);
      return;
    }
    if (!body) {
      return;
    }
    // Clear at once; the message is already in the timeline as pending.
    recalled.current = null;
    setText("");
    setMention(null);
    const sent = await onSend(body);
    if (sent === false) {
      // Mentions are `@handle` tokens, so restoring the text restores them.
      setText((current) => (current ? `${body}\n${current}` : body));
      textareaRef.current?.focus();
    }
  }, [files.attachments.length, onSend, sendWithFiles, text]);

  /**
   * Up in an empty composer brings back the last message sent, further Ups the
   * ones before it, Down the way back. Editing one makes it a new message.
   */
  const stepRecall = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      const at = recalled.current;
      const plain = !(event.shiftKey || event.altKey || event.metaKey);
      const up = event.key === "ArrowUp" && (text === "" || at !== null);
      const down = event.key === "ArrowDown" && at !== null;
      if (!(plain && (up || down) && recallMessage)) {
        return false;
      }
      const next = up ? (at ?? -1) + 1 : (at ?? 0) - 1;
      const message = next < 0 ? "" : recallMessage(next);
      event.preventDefault();
      if (message === undefined) {
        return true;
      }
      recalled.current = next < 0 ? null : next;
      setText(message);
      const node = event.currentTarget;
      window.requestAnimationFrame(() =>
        node.setSelectionRange(message.length, message.length)
      );
      return true;
    },
    [recallMessage, text]
  );

  /** Enter or Tab on the highlighted option: a participant or an app. */
  const pickActive = useCallback(() => {
    if (active) {
      pick(active);
    } else if (activeApp) {
      pickApp(activeApp);
    }
  }, [active, activeApp, pick, pickApp]);

  const mentionKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!(open && (active || activeApp))) {
        if (event.key === "Escape" && onLeave) {
          event.preventDefault();
          onLeave();
          return true;
        }
        return stepRecall(event);
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((current) => (current + step + total) % total);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pickActive();
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMention(null);
        return true;
      }
      return false;
    },
    [active, activeApp, onLeave, open, pickActive, stepRecall, total]
  );

  // Esc stops the lead while it works (no mention list open).
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Escape" && !open && leadStop.working) {
        event.preventDefault();
        leadStop.stop();
        return true;
      }
      return mentionKeyDown(event);
    },
    [leadStop, mentionKeyDown, open]
  );

  const closeMention = useCallback(() => setMention(null), []);
  const hasFiles = files.attachments.length > 0;
  const hasHeader = hasFiles || mentionedApps.length > 0;
  const canSubmit =
    !(files.uploading || files.failed || sendingFiles) &&
    (text.trim().length > 0 || files.attachmentIds.length > 0);

  return (
    <ChatComposer
      action="send"
      canSubmit={canSubmit}
      footer={
        <ComposerStrip
          action="send"
          contextUsage={usage}
          onPermissionModeChange={onPermissionModeChange}
          permissionMode={permissionMode}
          permissionModeDefault={permissionModeDefault}
          permissionModeOverridden={permissionModeOverridden}
        />
      }
      header={
        hasHeader ? (
          <>
            {mentionedApps.map((item) => (
              <EntityMentionChip
                item={item}
                key={item.id}
                onRemove={removeApp}
              />
            ))}
            {files.attachments.map((attachment) => (
              <AttachmentChip
                attachment={attachment}
                key={attachment.id}
                onRemove={files.remove}
              />
            ))}
          </>
        ) : undefined
      }
      label="Message the task"
      onChange={onChange}
      onFiles={threadId ? files.add : undefined}
      onKeyDown={onKeyDown}
      onStop={leadStop.onStop}
      onSubmit={send}
      overlay={
        open ? (
          <MentionList
            activeId={activeId}
            agents={matches.agents}
            apps={appMatches}
            id={listId}
            onHover={hover}
            onHoverApp={hoverApp}
            onPick={pick}
            onPickApp={pickApp}
            people={matches.people}
          />
        ) : null
      }
      placeholder={
        parked
          ? "Ask Handoff about this task — it won't start work until you say so"
          : "Reply to the task…"
      }
      sending={sendingFiles}
      submitLabel="Send message"
      textareaProps={{
        "aria-activedescendant": activeId,
        "aria-autocomplete": "list",
        "aria-controls": open ? listId : undefined,
        "aria-expanded": open,
        onBlur: closeMention,
        role: "combobox",
      }}
      textareaRef={textareaRef}
      tools={
        <>
          {threadId ? <AttachButton onFiles={files.add} /> : null}
          <ComposerToolButton
            label="Mention an agent or app (@)"
            onClick={startMention}
          >
            <Icon className="size-4" icon={AtIcon} />
          </ComposerToolButton>
        </>
      }
      tray={
        mentioned.length > 0 ? (
          <Recipients mentioned={mentioned} onRemove={removeMention} />
        ) : null
      }
      value={text}
    />
  );
};
