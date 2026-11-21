import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { cn } from "cn";
import { AtSignIcon } from "lucide-react";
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
import {
  ChatComposer,
  ComposerStrip,
} from "#/components/composer/chat-composer.tsx";
import {
  ComposerToolButton,
  ComposerTrayChip,
  keepFocus,
} from "#/components/composer/composer-frame.tsx";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import {
  AvatarWithPip,
  agentDisplay,
  agentPipTone,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import type {
  AgentParticipant,
  HumanParticipant,
  Participant,
} from "#/lib/thread-types.ts";
import { mentionedAgents } from "#/lib/thread-types.ts";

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
      <span className="text-fg-3 truncate font-mono text-[11px]">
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
  id: string;
  onHover: (participant: Participant) => void;
  onPick: (participant: Participant) => void;
  people: HumanParticipant[];
}

const MentionGroup = ({
  heading,
  items,
  ...rest
}: Omit<MentionListProps, "agents" | "people"> & {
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

/** DESIGN.md 5.12 popover above the composer: agents first, then people. */
const MentionList = ({ agents, people, ...rest }: MentionListProps) => (
  <div
    aria-label="Mention someone"
    className="bg-popover shadow-pop animate-pop-in absolute bottom-[calc(100%+6px)] left-1 z-20 max-h-[min(320px,50vh)] w-72 max-w-[calc(100%-8px)] overflow-y-auto rounded-xl p-1"
    id={rest.id}
    role="listbox"
  >
    <MentionGroup {...rest} heading="Agents" items={agents} />
    <MentionGroup {...rest} heading="People" items={people} />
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
    <span className="text-fg-4 shrink-0">To</span>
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
  /** Context-window usage for the ring; sample numbers until a backend reports it. */
  contextUsage?: ContextUsage;
  handle?: Ref<ThreadComposerHandle>;
  onPermissionModeChange?: (mode: PermissionMode) => void;
  /** Resolves false when the send failed, so the text can be restored. */
  onSend: (text: string) => Promise<boolean>;
  /** Called on each edit of the text (the caller throttles it). */
  onTyping?: () => void;
  /** Mentionable people (the viewer is left out). */
  people: HumanParticipant[];
  /** The thread's enforced permission mode; undefined while loading. */
  permissionMode?: PermissionMode;
}

/** Thread reply composer: the shared chat shell plus `@` mentions. */
export const ThreadComposer = ({
  agents,
  contextUsage,
  handle,
  onPermissionModeChange,
  onSend,
  onTyping,
  people,
  permissionMode,
}: ThreadComposerProps) => {
  const [text, setText] = useState("");
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const listId = useId();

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
  const open = options.length > 0;
  const active = options[Math.min(activeIndex, options.length - 1)];
  const activeId = open && active ? optionId(listId, active) : undefined;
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
  const splice = useCallback(
    (from: number, to: number, insert: string) => {
      const next = text.slice(0, from) + insert + text.slice(to);
      const caret = from + insert.length;
      setText(next);
      setMention(mentionAt(next, caret));
      setActiveIndex(0);
      // After React has committed the new value.
      window.setTimeout(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(caret, caret);
      });
    },
    [text]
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

  const removeMention = useCallback(
    (agent: AgentParticipant) =>
      setText((current) => withoutMention(current, agent.handle)),
    []
  );

  const send = useCallback(async () => {
    const body = text.trim();
    if (!body) {
      return;
    }
    // Clear at once; the message is already in the timeline as pending.
    setText("");
    setMention(null);
    const sent = await onSend(body);
    if (sent === false) {
      // Mentions are `@handle` tokens, so restoring the text restores them.
      setText((current) => (current ? `${body}\n${current}` : body));
      textareaRef.current?.focus();
    }
  }, [onSend, text]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!(open && active)) {
        return false;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex(
          (current) => (current + step + options.length) % options.length
        );
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(active);
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMention(null);
        return true;
      }
      return false;
    },
    [active, open, options.length, pick]
  );

  const closeMention = useCallback(() => setMention(null), []);

  return (
    <ChatComposer
      action="send"
      footer={
        <ComposerStrip
          action="send"
          contextUsage={contextUsage}
          onPermissionModeChange={onPermissionModeChange}
          permissionMode={permissionMode}
        />
      }
      label="Message the thread"
      onChange={onChange}
      onKeyDown={onKeyDown}
      onSubmit={send}
      overlay={
        open ? (
          <MentionList
            activeId={activeId}
            agents={matches.agents}
            id={listId}
            onHover={hover}
            onPick={pick}
            people={matches.people}
          />
        ) : null
      }
      placeholder="Reply to the thread…"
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
        <ComposerToolButton label="Mention an agent (@)" onClick={startMention}>
          <AtSignIcon className="size-4" />
        </ComposerToolButton>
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
