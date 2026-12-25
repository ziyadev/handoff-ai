import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import {
  Add01Icon,
  AtIcon,
  Attachment01Icon,
  BubbleChatAddIcon,
  Delete02Icon,
  Folder01Icon,
  FolderOpenIcon,
  SlashIcon,
  TaskAdd01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type {
  ChangeEvent,
  ClipboardEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
} from "react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { ChatModePicker } from "#/components/chat/composer/chat-mode-picker.tsx";
import { ChatModelPicker } from "#/components/chat/composer/chat-model-picker.tsx";
import type {
  SlashCommand,
  SlashCommandId,
  TokenQuery,
} from "#/components/chat/composer/composer-logic.ts";
import {
  chatDraftKey,
  filterCommands,
  filterMentionables,
  isBigPaste,
  mentionAt,
  NEW_CHAT_PLACEHOLDERS,
  pastedFileName,
  REPLY_PLACEHOLDERS,
  readChatDraft,
  rotatingPlaceholder,
  SLASH_COMMANDS,
  slashAt,
  spliceText,
  TASK_PREFIX,
  writeChatDraft,
} from "#/components/chat/composer/composer-logic.ts";
import type { ComposerMenuItem } from "#/components/chat/composer/composer-menu.tsx";
import {
  ComposerMenu,
  menuOptionId,
} from "#/components/chat/composer/composer-menu.tsx";
import {
  AUTO_FOLDER,
  FolderBadge,
  FolderPicker,
  useFolderActions,
} from "#/components/chat/composer/folder-picker.tsx";
import {
  AttachmentChip,
  ComposerFooter,
  ComposerFrame,
  ComposerHeader,
  ComposerSubmit,
  ComposerTextarea,
  ComposerToolButton,
} from "#/components/composer/composer-frame.tsx";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import { formatTokens } from "#/components/composer/context-ring.tsx";
import type { AttachmentsState } from "#/components/composer/use-attachments.ts";
import { Icon } from "#/components/ui/icon.tsx";
import { chatQuery } from "#/lib/chats-api.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { useAgentRoles } from "#/lib/team.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { useViewer } from "#/lib/viewer.ts";

/** What a chat that doesn't exist yet will start with (chats.create). */
export interface ChatSettings {
  /** null/undefined = Handoff's own model. */
  modelId?: string | null;
  /** undefined = the default chats.create gives. */
  permissionMode?: PermissionMode;
}

export interface ChatInputProps {
  attachments: AttachmentsState;
  /** The chat this composer replies in; undefined before the first message. */
  chatId?: Id<"threads">;
  /** The greeting's big composer (more lines) or the docked one. */
  docked: boolean;
  onChange: (text: string) => void;
  /** Picks the folder (repository) a new chat looks at; omitted once it exists. */
  onRepositoryChange?: (id: string) => void;
  /** A new chat's model and permission mode changed. */
  onSettingsChange?: (settings: ChatSettings) => void;
  onSubmit: () => void;
  /** The first hint; the composer rotates through a few more while empty. */
  placeholder: string;
  /** The viewer's own message `back` steps from the latest (Up brings it back). */
  recallMessage?: (back: number) => string | undefined;
  /** `undefined` = Handoff picks (the default folder). */
  repositoryId?: Id<"repositories">;
  sending: boolean;
  /** A new chat's picks (model, permission mode). */
  settings?: ChatSettings;
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

const NO_REPOSITORIES: readonly Repository[] = [];
const PLACEHOLDER_MS = 4000;
const NO_SETTINGS: ChatSettings = {};

const composerDefaultsQuery = convexQuery(api.chats.composerDefaults, {});

const commandIcon: Record<SlashCommandId, ReactNode> = {
  task: <Icon className="size-4" icon={TaskAdd01Icon} />,
  folder: <Icon className="size-4" icon={Folder01Icon} />,
  browse: <Icon className="size-4" icon={FolderOpenIcon} />,
  attach: <Icon className="size-4" icon={Attachment01Icon} />,
  clear: <Icon className="size-4" icon={Delete02Icon} />,
  "new-chat": <Icon className="size-4" icon={BubbleChatAddIcon} />,
};

const commandItem = (command: SlashCommand): ComposerMenuItem => ({
  id: command.id,
  label: command.label,
  detail: command.hint,
  icon: commandIcon[command.id],
  trailing: `/${command.name}`,
});

/** What the ring says once Handoff's history reaches its budget. */
const HISTORY_NOTE =
  "Past this budget the oldest turns are left out of what Handoff sees. Its input also carries instructions, tools and the chat state.";

/** Handoff's history budget on its latest turn in this chat (orchestratorStats.contextUsage). */
const useChatContextUsage = (
  chatId: Id<"threads"> | undefined
): ContextUsage | undefined => {
  const { data } = useQuery(
    convexQuery(
      api.orchestratorStats.contextUsage,
      chatId ? { threadId: chatId } : "skip"
    )
  );
  return useMemo(
    () =>
      data
        ? {
            breakdown: { conversation: 0, files: 0, system: 0 },
            facts: [
              { label: "Messages kept", value: String(data.historyMessages) },
              {
                label: "Last turn input",
                value: `${formatTokens(data.inputTokens)} tokens`,
              },
            ],
            heading: "Context",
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

/** The empty composer's hint, a new one every few seconds while empty. */
const useRotatingPlaceholder = (
  first: string,
  docked: boolean,
  idle: boolean
): string => {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!idle || prefersReducedMotion()) {
      return;
    }
    const timer = window.setInterval(
      () => setTick((current) => current + 1),
      PLACEHOLDER_MS
    );
    return () => window.clearInterval(timer);
  }, [idle]);
  const hints = useMemo(
    () => [
      first,
      ...(docked ? REPLY_PLACEHOLDERS : NEW_CHAT_PLACEHOLDERS).filter(
        (hint) => hint !== first
      ),
    ],
    [docked, first]
  );
  return rotatingPlaceholder(hints, tick);
};

/** Keeps the text per chat (and for the new chat) across reloads. */
const useChatDraft = (
  chatId: Id<"threads"> | undefined,
  text: string,
  onChange: (text: string) => void
) => {
  const { id: userId } = useViewer();
  const key = chatDraftKey(userId, chatId);
  const restoredFor = useRef<string | null>(null);
  const latest = useRef({ onChange, text });
  latest.current = { onChange, text };
  useEffect(() => {
    if (restoredFor.current === key) {
      return;
    }
    restoredFor.current = key;
    const saved = readChatDraft(key);
    if (saved && latest.current.text.length === 0) {
      latest.current.onChange(saved);
    }
  }, [key]);
  useEffect(() => {
    if (restoredFor.current === key) {
      writeChatDraft(key, text);
    }
  }, [key, text]);
};

type OpenMenu =
  | { kind: "mention"; token: TokenQuery }
  | { kind: "slash"; token: TokenQuery };

/**
 * The Home chat's composer: text with `/` commands and `@` agents, files
 * (attach, paste, drop; big pastes become a text file), the folder the
 * chat works in, Handoff's model, what it may do without asking, and how
 * full its context is.
 */
export const ChatInput = ({
  attachments,
  chatId,
  docked,
  onChange,
  onRepositoryChange,
  onSettingsChange,
  onSubmit,
  placeholder,
  recallMessage,
  repositoryId,
  sending,
  settings = NO_SETTINGS,
  text,
  textareaRef,
}: ChatInputProps) => {
  const navigate = useNavigate();
  const listId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const { data: chat } = useQuery(chatQuery(chatId));
  const { data: defaults } = useQuery(composerDefaultsQuery);
  const { roles } = useAgentRoles();
  const usage = useChatContextUsage(chatId);
  const setThreadMode = useMutation(api.threads.setPermissionMode);
  const setChatModel = useMutation(api.chats.setModel);
  const repositories =
    overview === null ? NO_REPOSITORIES : overview?.repositories;
  const [folderOpen, setFolderOpen] = useState(false);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  /** Which own message Up has brought back; null while writing a new one. */
  const recalled = useRef<number | null>(null);
  useChatDraft(chatId, text, onChange);
  const shownPlaceholder = useRotatingPlaceholder(
    placeholder,
    docked,
    text.length === 0
  );
  const folder = useFolderActions(onRepositoryChange);

  const blocked =
    text.trim().length === 0 ||
    sending ||
    attachments.uploading ||
    attachments.failed;

  // ---- The `/` and `@` menus ------------------------------------------------
  const mentionables = useMemo(
    () =>
      roles.map((role) => ({
        id: role._id,
        handle: role.slug,
        name: role.name,
        detail: role.purpose,
        role,
      })),
    [roles]
  );
  const commands = useMemo(
    () =>
      menu?.kind === "slash"
        ? filterCommands(SLASH_COMMANDS, menu.token.query)
        : [],
    [menu]
  );
  const mentions = useMemo(
    () =>
      menu?.kind === "mention"
        ? filterMentionables(mentionables, menu.token.query)
        : [],
    [mentionables, menu]
  );
  const menuItems = useMemo<ComposerMenuItem[]>(() => {
    if (menu?.kind === "slash") {
      return commands.map(commandItem);
    }
    return mentions.map((item) => ({
      id: item.id,
      label: item.name,
      detail: item.detail,
      icon: <RoleAvatar role={item.role} size={18} />,
      trailing: `@${item.handle}`,
    }));
  }, [commands, mentions, menu]);
  const menuOpen = menu !== null && menuItems.length > 0;
  const active = Math.min(activeIndex, Math.max(0, menuItems.length - 1));
  const activeItem = menuOpen ? menuItems[active] : undefined;
  const activeId = activeItem ? menuOptionId(listId, activeItem.id) : undefined;

  const refreshMenu = useCallback((value: string, caret: number) => {
    const slash = slashAt(value, caret);
    const mention = slash ? null : mentionAt(value, caret);
    let next: OpenMenu | null = null;
    if (slash) {
      next = { kind: "slash", token: slash };
    } else if (mention) {
      next = { kind: "mention", token: mention };
    }
    setMenu(next);
    setActiveIndex(0);
  }, []);

  /** Replaces `text[from, to)`, then puts focus and caret after the insert. */
  const splice = useCallback(
    (from: number, to: number, insert: string) => {
      const next = spliceText(text, from, to, insert);
      onChange(next.text);
      setMenu(null);
      window.setTimeout(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(next.caret, next.caret);
      });
    },
    [onChange, text, textareaRef]
  );

  /** Types `token` at the caret (a space before it when needed) and opens its menu. */
  const typeToken = useCallback(
    (token: string) => {
      const field = textareaRef.current;
      const focused = field !== null && document.activeElement === field;
      const from = focused ? field.selectionStart : text.length;
      const to = focused ? field.selectionEnd : text.length;
      const before = text.slice(0, from);
      const lead = before.length > 0 && !before.endsWith(" ") ? " " : "";
      const next = spliceText(text, from, to, `${lead}${token}`);
      onChange(next.text);
      refreshMenu(next.text, next.caret);
      window.setTimeout(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(next.caret, next.caret);
      });
    },
    [onChange, refreshMenu, text, textareaRef]
  );

  const openCommands = useCallback(() => {
    if (text.trim().length === 0) {
      typeToken("/");
      return;
    }
    // A command only opens on an empty message: show the list without typing.
    setMenu({ kind: "slash", token: { query: "", start: -1 } });
    setActiveIndex(0);
    textareaRef.current?.focus();
  }, [text, textareaRef, typeToken]);
  const openMentions = useCallback(() => typeToken("@"), [typeToken]);

  const runCommand = useCallback(
    (id: SlashCommandId) => {
      const token = menu?.kind === "slash" ? menu.token : null;
      // Drop the typed `/name` first (if the command was typed).
      const rest =
        token && token.start >= 0
          ? spliceText(
              text,
              token.start,
              token.start + token.query.length + 1,
              ""
            ).text
          : text;
      setMenu(null);
      if (id === "task") {
        const body = rest.startsWith(TASK_PREFIX)
          ? rest
          : `${TASK_PREFIX}${rest}`;
        onChange(body);
        window.setTimeout(() => {
          textareaRef.current?.focus();
          textareaRef.current?.setSelectionRange(body.length, body.length);
        });
        return;
      }
      onChange(rest);
      if (id === "clear") {
        onChange("");
        attachments.clear();
        return;
      }
      if (id === "attach") {
        fileInputRef.current?.click();
        return;
      }
      if (id === "new-chat") {
        navigate({ to: "/dashboard" }).catch(() => undefined);
        return;
      }
      if (!onRepositoryChange) {
        toast(
          "This chat already has its folder. Start a new chat to work somewhere else."
        );
        return;
      }
      if (id === "folder") {
        setFolderOpen(true);
        return;
      }
      folder.browse();
    },
    [
      attachments,
      folder,
      menu,
      navigate,
      onChange,
      onRepositoryChange,
      text,
      textareaRef,
    ]
  );

  const pick = useCallback(
    (index: number) => {
      if (menu?.kind === "slash") {
        const command = commands[index];
        if (command) {
          runCommand(command.id);
        }
        return;
      }
      const mention = mentions[index];
      if (menu?.kind === "mention" && mention) {
        const { start, query } = menu.token;
        splice(start, start + query.length + 1, `@${mention.handle} `);
      }
    },
    [commands, mentions, menu, runCommand, splice]
  );

  // ---- Text events -----------------------------------------------------------
  const change = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      recalled.current = null;
      onChange(event.target.value);
      refreshMenu(event.target.value, event.target.selectionStart);
    },
    [onChange, refreshMenu]
  );

  const { add: addFiles } = attachments;
  const paste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = Array.from(event.clipboardData.files);
      const pasted = event.clipboardData.getData("text/plain");
      if (files.length > 0 && !pasted) {
        event.preventDefault();
        addFiles(files);
        return;
      }
      if (isBigPaste(pasted)) {
        event.preventDefault();
        const name = pastedFileName(
          attachments.attachments.map((item) => item.file.name)
        );
        addFiles([new File([pasted], name, { type: "text/plain" })]);
        toast(`Long paste attached as ${name}`);
      }
    },
    [addFiles, attachments.attachments]
  );

  /**
   * Up in an empty composer brings back the last message sent, further Ups the
   * ones before it, Down the way back.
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
      onChange(message);
      const node = event.currentTarget;
      window.requestAnimationFrame(() =>
        node.setSelectionRange(message.length, message.length)
      );
      return true;
    },
    [onChange, recallMessage, text]
  );

  const menuKey = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!menuOpen) {
        return false;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActiveIndex(
          (current) => (current + step + menuItems.length) % menuItems.length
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
        setMenu(null);
        return true;
      }
      return false;
    },
    [active, menuItems.length, menuOpen, pick]
  );

  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        event.nativeEvent.isComposing ||
        menuKey(event) ||
        stepRecall(event)
      ) {
        return;
      }
      if (event.key === "Escape") {
        event.currentTarget.blur();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (!blocked) {
          onSubmit();
        }
      }
    },
    [blocked, menuKey, onSubmit, stepRecall]
  );

  const closeMenu = useCallback(() => setMenu(null), []);

  const chooseFiles = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      if (files.length > 0) {
        addFiles(files);
      }
      event.target.value = "";
    },
    [addFiles]
  );
  const openFiles = useCallback(() => fileInputRef.current?.click(), []);

  // ---- Settings: model and permission mode -------------------------------------
  const permissionMode = chatId
    ? chat?.permissionMode
    : (settings.permissionMode ?? defaults?.permissionMode);
  const changeMode = useCallback(
    (mode: PermissionMode) => {
      if (!chatId) {
        onSettingsChange?.({ ...settings, permissionMode: mode });
        return;
      }
      setThreadMode({ threadId: chatId, mode }).catch((error: unknown) =>
        toast.error(threadErrorMessage(error, "Couldn't change that."))
      );
    },
    [chatId, onSettingsChange, setThreadMode, settings]
  );
  let modelValue: string | null | undefined = settings.modelId;
  if (chatId) {
    modelValue = chat?.modelPinned ? chat.modelId : null;
  }
  const changeModel = useCallback(
    (modelId: string | null) => {
      if (!chatId) {
        onSettingsChange?.({ ...settings, modelId });
        return;
      }
      setChatModel({ chatId, modelId }).catch((error: unknown) =>
        toast.error(threadErrorMessage(error, "Couldn't switch the model."))
      );
    },
    [chatId, onSettingsChange, setChatModel, settings]
  );

  const chatRepository = useMemo(
    () => repositories?.find((repo) => repo._id === chat?.repositoryId),
    [chat?.repositoryId, repositories]
  );

  let folderControl: ReactNode = null;
  if (onRepositoryChange) {
    folderControl = (
      <FolderPicker
        actions={folder}
        onChange={onRepositoryChange}
        onOpenChange={setFolderOpen}
        open={folderOpen}
        repositories={repositories}
        value={repositoryId ?? AUTO_FOLDER}
      />
    );
  } else if (chatId) {
    folderControl = <FolderBadge repository={chatRepository} />;
  }

  return (
    <div className="relative" data-slot="chat-input">
      {menuOpen ? (
        <ComposerMenu
          activeIndex={active}
          heading={menu?.kind === "slash" ? "Commands" : "Bring in an agent"}
          id={listId}
          items={menuItems}
          onHover={setActiveIndex}
          onPick={pick}
          placement={docked ? "above" : "below"}
        />
      ) : null}
      <ComposerFrame onFiles={attachments.add}>
        <ComposerHeader
          className="px-2.5 pt-2.5 pb-0"
          open={attachments.attachments.length > 0}
        >
          {attachments.attachments.map((attachment) => (
            <AttachmentChip
              attachment={attachment}
              key={attachment.id}
              onRemove={attachments.remove}
            />
          ))}
        </ComposerHeader>
        <ComposerTextarea
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          aria-controls={menuOpen ? listId : undefined}
          aria-expanded={menuOpen}
          aria-label="Message Handoff"
          className={cn(
            "px-4 leading-[1.5]",
            docked
              ? "max-h-[40vh] min-h-[calc(1lh+24px)] pt-3.5 pb-2"
              : "max-h-[40vh] min-h-[calc(2lh+28px)] pt-4 pb-3 text-lg"
          )}
          onBlur={closeMenu}
          onChange={change}
          onKeyDown={keyDown}
          onPaste={paste}
          placeholder={shownPlaceholder}
          ref={textareaRef}
          role="combobox"
          value={text}
        />
        <ComposerFooter className="flex-nowrap gap-0.5 px-2 pt-0.5 pb-2">
          <ComposerToolButton
            label="Attach files or images"
            onClick={openFiles}
          >
            <Icon className="size-4" icon={Add01Icon} />
          </ComposerToolButton>
          <input
            aria-hidden="true"
            className="hidden"
            data-slot="composer-file-input"
            multiple
            onChange={chooseFiles}
            ref={fileInputRef}
            tabIndex={-1}
            type="file"
          />
          <ComposerToolButton label="Commands (/)" onClick={openCommands}>
            <Icon className="size-4" icon={SlashIcon} />
          </ComposerToolButton>
          <ComposerToolButton
            label="Bring in an agent (@)"
            onClick={openMentions}
          >
            <Icon className="size-4" icon={AtIcon} />
          </ComposerToolButton>
          {folderControl}
          {folder.dialog}
          <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-1">
            <ChatModelPicker
              leadModelId={defaults?.modelId}
              onChange={changeModel}
              value={modelValue}
            />
            <ChatModePicker onChange={changeMode} value={permissionMode} />
          </span>
          <ComposerSubmit
            action="send"
            contextUsage={usage}
            disabled={blocked}
            label="Send"
            loading={sending}
            onClick={onSubmit}
          />
        </ComposerFooter>
      </ComposerFrame>
    </div>
  );
};
