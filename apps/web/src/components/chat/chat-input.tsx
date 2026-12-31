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
  UserAdd01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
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
import { ChatModelPicker } from "#/components/chat/composer/chat-model-picker.tsx";
import type {
  SlashCommand,
  SlashCommandId,
  TokenQuery,
} from "#/components/chat/composer/composer-logic.ts";
import {
  chatDraftKey,
  escapeStops,
  filterCommands,
  filterMentionables,
  isBigPaste,
  isTooLongToSend,
  looksLikeSecret,
  mentionAt,
  mentionedIn,
  newChatPlaceholders,
  pastedFileName,
  REPLY_PLACEHOLDERS,
  readChatDraft,
  rotatingPlaceholder,
  SLASH_COMMANDS,
  slashAt,
  spliceText,
  TASK_PREFIX,
  withoutMention,
  writeChatDraft,
} from "#/components/chat/composer/composer-logic.ts";
import type { ComposerMenuItem } from "#/components/chat/composer/composer-menu.tsx";
import {
  ComposerMenu,
  menuOptionId,
} from "#/components/chat/composer/composer-menu.tsx";
import {
  AUTO_FOLDER,
  FolderPicker,
  useFolderActions,
} from "#/components/chat/composer/folder-picker.tsx";
import type { Talkable } from "#/components/chat/composer/talk-to.ts";
import {
  TalkableAvatar,
  useTalkables,
} from "#/components/chat/composer/talk-to-switcher.tsx";
import {
  ChatComposer,
  ComposerStrip,
} from "#/components/composer/chat-composer.tsx";
import {
  AttachmentChip,
  ComposerToolButton,
  ComposerTrayChip,
} from "#/components/composer/composer-frame.tsx";
import type { ContextUsage } from "#/components/composer/context-ring.tsx";
import { formatTokens } from "#/components/composer/context-ring.tsx";
import {
  EntityMentionChip,
  EntityMentionIcon,
  useEntityMentionables,
} from "#/components/composer/entity-mentions.tsx";
import type { AttachmentsState } from "#/components/composer/use-attachments.ts";
import { Icon } from "#/components/ui/icon.tsx";
import { chatQuery } from "#/lib/chats-api.ts";
import type { EntityMentionable } from "#/lib/entity-mentions.ts";
import {
  filterEntityMentionables,
  mentionedEntities,
} from "#/lib/entity-mentions.ts";
import { onboardingSavedQuery, savedWorks } from "#/lib/onboarding.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";
import { repositoryLabel } from "#/lib/repo-label.ts";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { openNewAgent, openNewTeam } from "#/lib/team-create.ts";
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
  /** Docked at the bottom of a conversation, or centred on the greeting. */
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
  /** Who the chat talks to ("Talking to …"), at the end of the footer strip. */
  switcher?: ReactNode;
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

/** A field, or an open dialog or menu, that Esc belongs to. */
const ESCAPE_OWNER =
  "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']";

/**
 * Esc anywhere on the chat stops Handoff while it works, unless a field,
 * dialog or menu takes it (the composer's own Esc is handled in keyDown).
 */
const useEscapeToStop = (working: boolean, stop: () => void) => {
  useEffect(() => {
    if (!working) {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(ESCAPE_OWNER)) {
        return;
      }
      if (document.querySelector("[role='dialog'], [role='menu']")) {
        return;
      }
      stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stop, working]);
};

/**
 * Handoff is on a turn in this chat: Stop shows in the composer (next to
 * Send once something is typed) and Esc stops it too.
 */
const useChatStop = (
  chatId: Id<"threads"> | undefined,
  chatWorking: boolean | undefined
) => {
  const stopChat = useMutation(api.chats.stop);
  const working = chatWorking === true;
  const stop = useCallback(() => {
    if (!chatId) {
      return;
    }
    stopChat({ chatId }).catch((error: unknown) =>
      toast.error(threadErrorMessage(error, "Couldn't stop Handoff."))
    );
  }, [chatId, stopChat]);
  useEscapeToStop(working, stop);
  // Stop stays up the whole time Handoff works, also with text typed.
  return { onStop: working ? stop : undefined, stop, working };
};

const NO_REPOSITORIES: readonly Repository[] = [];
const PLACEHOLDER_MS = 4000;
const NO_SETTINGS: ChatSettings = {};

export const composerDefaultsQuery = convexQuery(
  api.chats.composerDefaults,
  {}
);

const commandIcon: Record<SlashCommandId, ReactNode> = {
  task: <Icon className="size-4" icon={TaskAdd01Icon} />,
  folder: <Icon className="size-4" icon={Folder01Icon} />,
  browse: <Icon className="size-4" icon={FolderOpenIcon} />,
  attach: <Icon className="size-4" icon={Attachment01Icon} />,
  clear: <Icon className="size-4" icon={Delete02Icon} />,
  "new-chat": <Icon className="size-4" icon={BubbleChatAddIcon} />,
  "new-team": <Icon className="size-4" icon={UserGroupIcon} />,
  "new-agent": <Icon className="size-4" icon={UserAdd01Icon} />,
};

/** The text without the `/name` being typed (when there is one). */
const withoutToken = (
  text: string,
  token: { query: string; start: number } | null
): string =>
  token && token.start >= 0
    ? spliceText(text, token.start, token.start + token.query.length + 1, "")
        .text
    : text;

/** `/team` and `/agent`: the create dialogs (what follows `/team` describes it). */
const openCreateDialog = (id: SlashCommandId, rest: string): boolean => {
  if (id === "new-team") {
    openNewTeam(rest.trim() ? { description: rest } : {});
    return true;
  }
  if (id === "new-agent") {
    openNewAgent();
    return true;
  }
  return false;
};

/** The open list's heading: commands, agents to talk to, or apps too. */
const menuHeading = (menu: OpenMenu | null, withApps: boolean): string => {
  if (menu?.kind === "slash") {
    return "Commands";
  }
  return withApps ? "Talk to or mention" : "Talk to";
};

/** An app in the `@` list: its icon tile, name, what it's for and its handle. */
const entityMenuItem = (item: EntityMentionable): ComposerMenuItem => ({
  id: `${item.type}-${item.id}`,
  label: item.label,
  detail: item.detail,
  icon: <EntityMentionIcon item={item} />,
  ownTile: true,
  trailing: `@${item.handle}`,
  group: "Apps",
});

const commandItem = (command: SlashCommand): ComposerMenuItem => ({
  id: command.id,
  label: command.label,
  detail: command.hint,
  icon: commandIcon[command.id],
  trailing: `/${command.name}`,
});

/** What the ring says once Handoff's history reaches its budget. */
const HISTORY_NOTE =
  "Past this budget the oldest turns are summarized: Handoff keeps the summary and the recent turns. Its input also carries instructions, tools and the chat state.";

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
  // Hints for the person's own work (onboarding's picks).
  const { data: saved } = useQuery(onboardingSavedQuery);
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
      ...(docked
        ? REPLY_PLACEHOLDERS
        : newChatPlaceholders(savedWorks(saved))
      ).filter((hint) => hint !== first),
    ],
    [docked, first, saved]
  );
  return rotatingPlaceholder(hints, tick);
};

/**
 * A chat that has started changes its folder from the composer's folder
 * button (chats.setRepository): big jobs (200 CVs, a video) get one at any
 * time. Tasks already started keep theirs.
 */
const useChatFolderChange = (
  chatId: Id<"threads"> | undefined,
  repositories: readonly Repository[] | undefined
): ((id: string) => void) | undefined => {
  const setRepository = useMutation(api.chats.setRepository);
  const change = useCallback(
    (id: string) => {
      if (!chatId) {
        return;
      }
      const picked = repositories?.find((repo) => repo._id === id);
      setRepository({
        chatId,
        repositoryId: id ? (id as Id<"repositories">) : null,
      })
        .then(() => {
          toast.success(
            picked
              ? `This chat works in ${repositoryLabel(picked)} now`
              : "This chat works without a folder now"
          );
        })
        .catch((error: unknown) => {
          toast.error(
            threadErrorMessage(error, "Couldn't change the folder. Try again.")
          );
        });
    },
    [chatId, repositories, setRepository]
  );
  return chatId ? change : undefined;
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
  const restoring = useRef<string | null>(null);
  const latest = useRef({ onChange, text });
  latest.current = { onChange, text };
  useEffect(() => {
    if (restoredFor.current === key) {
      return;
    }
    restoredFor.current = key;
    const saved = readChatDraft(key);
    if (saved && latest.current.text.length === 0) {
      restoring.current = saved;
      latest.current.onChange(saved);
    }
  }, [key]);
  useEffect(() => {
    if (restoredFor.current !== key) {
      return;
    }
    // Until the restored draft is in the box, the empty box isn't a change:
    // writing it would delete the draft (and clear it in another window).
    if (restoring.current !== null) {
      if (text === restoring.current) {
        restoring.current = null;
      }
      return;
    }
    writeChatDraft(key, text);
  }, [key, text]);
  // The same chat in another window: when its draft changes there (sent, so
  // removed, or edited) and this window still shows the old text, follow it,
  // so a message sent in one window isn't left behind to be sent twice.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key || event.oldValue === null) {
        return;
      }
      if (latest.current.text === event.oldValue) {
        latest.current.onChange(event.newValue ?? "");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
};

interface TrayRoleChipProps {
  item: Talkable;
  onRemove: (handle: string) => void;
}

/** An `@mentioned` agent in the tray; removing it removes the mention. */
const TrayRoleChip = ({ item, onRemove }: TrayRoleChipProps) => {
  const remove = useCallback(() => onRemove(item.handle), [item, onRemove]);
  return (
    <ComposerTrayChip
      icon={<TalkableAvatar item={item} size={14} />}
      label={item.name}
      onRemove={remove}
      removeLabel={`Remove mention of ${item.name}`}
    />
  );
};

interface MentionTrayProps {
  mentioned: Talkable[];
  onRemove: (handle: string) => void;
}

/** Tray line: "Asking" then the `@mentioned` one(s), who answer this message. */
const MentionTray = ({ mentioned, onRemove }: MentionTrayProps) => (
  <>
    <span className="text-fg-3 shrink-0">Asking</span>
    <ul
      aria-label="Who answers this message"
      className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden"
    >
      {mentioned.map((item) => (
        <TrayRoleChip item={item} key={item.id} onRemove={onRemove} />
      ))}
    </ul>
  </>
);

interface ChatSettingsControlArgs {
  chat: ChatModeAndModel | null | undefined;
  chatId: Id<"threads"> | undefined;
  /** A new chat's permission mode before one is picked (chats.composerDefaults). */
  defaultMode: PermissionMode | undefined;
  onSettingsChange: ((settings: ChatSettings) => void) | undefined;
  settings: ChatSettings;
}

interface ChatModeAndModel {
  modelId?: string | null;
  modelPinned?: boolean;
  permissionMode?: PermissionMode;
}

/**
 * The chat's permission mode and Handoff's model: a new chat keeps its picks
 * in `settings` until chats.create; a started chat changes them right away.
 */
const useChatSettingsControl = ({
  chat,
  chatId,
  defaultMode,
  onSettingsChange,
  settings,
}: ChatSettingsControlArgs) => {
  const setThreadMode = useMutation(api.threads.setPermissionMode);
  const setChatModel = useMutation(api.chats.setModel);
  const permissionMode = chatId
    ? chat?.permissionMode
    : (settings.permissionMode ?? defaultMode);
  const changeMode = useCallback(
    (mode: PermissionMode | null) => {
      // No "follow the default" item here (no defaultMode), so null never comes.
      if (!mode) {
        return;
      }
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

  return { changeMode, changeModel, modelValue, permissionMode };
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
  switcher,
  text,
  textareaRef,
}: ChatInputProps) => {
  const navigate = useNavigate();
  const listId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const { data: chat } = useQuery(chatQuery(chatId));
  const { data: defaults } = useQuery(composerDefaultsQuery);
  const talkables = useTalkables();
  const mentionables = useEntityMentionables();
  const usage = useChatContextUsage(chatId);
  const repositories =
    overview === null ? NO_REPOSITORIES : overview?.repositories;
  const [folderOpen, setFolderOpen] = useState(false);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  /** The text the "looks like a password" warning was shown for. */
  const secretWarned = useRef<string | null>(null);
  /** Which own message Up has brought back; null while writing a new one. */
  const recalled = useRef<number | null>(null);
  useChatDraft(chatId, text, onChange);
  const shownPlaceholder = useRotatingPlaceholder(
    placeholder,
    docked,
    text.length === 0
  );
  // A new chat's pick (the screen keeps it), else this chat's own folder.
  const chatFolderChange = useChatFolderChange(chatId, repositories);
  const onFolderChange = onRepositoryChange ?? chatFolderChange;
  const folder = useFolderActions(onFolderChange);
  // Too many files for one message: "Use a folder instead" picks one.
  const { folderOffer } = attachments;
  useEffect(() => {
    if (!onFolderChange) {
      folderOffer.current = null;
      return;
    }
    folderOffer.current = folder.available ? folder.browse : folder.openDialog;
    return () => {
      folderOffer.current = null;
    };
  }, [folder, folderOffer, onFolderChange]);

  const { onStop, stop, working } = useChatStop(chatId, chat?.working);

  // A long paste becomes an attachment, so files alone can be sent too.
  const canSubmit =
    (text.trim().length > 0 || attachments.attachmentIds.length > 0) &&
    !(attachments.uploading || attachments.failed);
  // Enter pressed while a file uploads: it sends once the file is up.
  const [sendWhenUploaded, setSendWhenUploaded] = useState(false);

  // ---- The `/` and `@` menus ------------------------------------------------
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
        ? filterMentionables(talkables, menu.token.query)
        : [],
    [talkables, menu]
  );
  // @app: the message is about that app; the agent gets its details.
  const appMatches = useMemo(
    () =>
      menu?.kind === "mention"
        ? filterEntityMentionables(mentionables, menu.token.query)
        : [],
    [mentionables, menu]
  );
  const menuItems = useMemo<ComposerMenuItem[]>(() => {
    if (menu?.kind === "slash") {
      return commands.map(commandItem);
    }
    // @someone: they answer that message (chats.send), not Handoff.
    return [
      ...mentions.map((item) => ({
        id: `${item.kind}-${item.id}`,
        label: item.name,
        detail: item.detail,
        icon: <TalkableAvatar item={item} />,
        trailing: `@${item.handle}`,
        group: item.kind === "role" ? "Agents" : "Orchestrators",
      })),
      ...appMatches.map(entityMenuItem),
    ];
  }, [appMatches, commands, mentions, menu]);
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
      // Drop the typed `/name` first (if the command was typed).
      const rest = withoutToken(
        text,
        menu?.kind === "slash" ? menu.token : null
      );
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
      if (openCreateDialog(id, rest)) {
        return;
      }
      if (!onFolderChange) {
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
      onFolderChange,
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
      const mention = mentions[index] ?? appMatches[index - mentions.length];
      if (menu?.kind === "mention" && mention) {
        const { start, query } = menu.token;
        splice(start, start + query.length + 1, `@${mention.handle} `);
      }
    },
    [appMatches, commands, mentions, menu, runCommand, splice]
  );

  // ---- Text events -----------------------------------------------------------
  const change = useCallback(
    (value: string, caret: number) => {
      recalled.current = null;
      onChange(value);
      refreshMenu(value, caret);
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
        return true;
      }
      if (!isBigPaste(pasted)) {
        return files.length === 0;
      }
      event.preventDefault();
      const name = pastedFileName(
        attachments.attachments.map((item) => item.file.name)
      );
      addFiles([new File([pasted], name, { type: "text/plain" })]);
      toast(`Long paste attached as ${name}`);
      return true;
    },
    [addFiles, attachments.attachments]
  );

  /**
   * A message too long to send as text goes in as an attached file (like a
   * big paste), so Enter never fails on it; the next Enter sends it.
   */
  const submit = useCallback(() => {
    if (isTooLongToSend(text)) {
      const name = pastedFileName(
        attachments.attachments.map((item) => item.file.name)
      );
      addFiles([new File([text], name, { type: "text/plain" })]);
      onChange("");
      toast(`Too long to send as a message, so it's attached as ${name}.`, {
        description: "Add a line about it if you like, then press Enter.",
      });
      return;
    }
    // A password or key: say once who sees it; the next Enter sends it.
    if (looksLikeSecret(text) && secretWarned.current !== text) {
      secretWarned.current = text;
      toast.warning("This looks like a password or key.", {
        description:
          "Your agents and the AI service will see it. Remove it, or press Enter again to send it anyway. If it's real, change it afterwards.",
      });
      return;
    }
    secretWarned.current = null;
    onSubmit();
  }, [addFiles, attachments.attachments, onChange, onSubmit, text]);
  // Enter was pressed while a file uploaded: send now that it's up (or
  // leave it in the composer if the upload failed).
  useEffect(() => {
    if (!sendWhenUploaded || attachments.uploading) {
      return;
    }
    setSendWhenUploaded(false);
    if (!attachments.failed) {
      submit();
    }
  }, [attachments.failed, attachments.uploading, sendWhenUploaded, submit]);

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
      if (menuKey(event) || stepRecall(event)) {
        return true;
      }
      if (event.key === "Escape" && escapeStops({ menuOpen, working })) {
        event.preventDefault();
        stop();
        return true;
      }
      if (
        event.key === "Enter" &&
        !event.shiftKey &&
        attachments.uploading &&
        !attachments.failed
      ) {
        event.preventDefault();
        setSendWhenUploaded(true);
        return true;
      }
      return false;
    },
    [
      attachments.failed,
      attachments.uploading,
      menuKey,
      menuOpen,
      stepRecall,
      stop,
      working,
    ]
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

  const { changeMode, changeModel, modelValue, permissionMode } =
    useChatSettingsControl({
      chat,
      chatId,
      defaultMode: defaults?.permissionMode,
      onSettingsChange,
      settings,
    });

  const chatRepository = useMemo(
    () => repositories?.find((repo) => repo._id === chat?.repositoryId),
    [chat?.repositoryId, repositories]
  );

  // `@handle`: that orchestrator or agent answers this message (chats.send).
  const mentioned = useMemo(
    () => mentionedIn(text, talkables),
    [talkables, text]
  );
  const removeMention = useCallback(
    (handle: string) => onChange(withoutMention(text, handle)),
    [onChange, text]
  );
  // `@app`: chips in the header; the send carries each one (chat-screen.tsx).
  const mentionedApps = useMemo(
    () => mentionedEntities(text, mentionables),
    [mentionables, text]
  );
  const removeApp = useCallback(
    (item: EntityMentionable) => onChange(withoutMention(text, item.handle)),
    [onChange, text]
  );
  const hasHeader =
    attachments.attachments.length > 0 || mentionedApps.length > 0;

  let folderControl: ReactNode = null;
  if (onFolderChange) {
    const value = onRepositoryChange ? repositoryId : chatRepository?._id;
    folderControl = (
      <FolderPicker
        actions={folder}
        onChange={onFolderChange}
        onOpenChange={setFolderOpen}
        open={folderOpen}
        repositories={repositories}
        value={value ?? AUTO_FOLDER}
      />
    );
  }

  return (
    <ChatComposer
      action="send"
      canSubmit={canSubmit}
      className="w-full"
      footer={
        <ComposerStrip
          action="send"
          contextUsage={usage}
          onPermissionModeChange={changeMode}
          permissionMode={permissionMode}
        >
          <ChatModelPicker
            leadModelId={defaults?.modelId}
            onChange={changeModel}
            value={modelValue}
          />
          {folderControl}
          {folder.dialog}
          {switcher}
        </ComposerStrip>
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
            {attachments.attachments.map((attachment) => (
              <AttachmentChip
                attachment={attachment}
                key={attachment.id}
                onRemove={attachments.remove}
              />
            ))}
          </>
        ) : undefined
      }
      label="Message Handoff"
      onChange={change}
      onFiles={attachments.add}
      onKeyDown={keyDown}
      onPaste={paste}
      onStop={onStop}
      onSubmit={submit}
      overlay={
        menuOpen ? (
          <ComposerMenu
            activeIndex={active}
            heading={menuHeading(menu, appMatches.length > 0)}
            id={listId}
            items={menuItems}
            onHover={setActiveIndex}
            onPick={pick}
            placement={docked ? "above" : "below"}
          />
        ) : null
      }
      placeholder={shownPlaceholder}
      sending={sending}
      submitLabel="Send"
      textareaProps={{
        "aria-activedescendant": activeId,
        "aria-autocomplete": "list",
        "aria-controls": menuOpen ? listId : undefined,
        "aria-expanded": menuOpen,
        onBlur: closeMenu,
        role: "combobox",
      }}
      textareaRef={textareaRef}
      tools={
        <>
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
            label="Mention an agent or app (@)"
            onClick={openMentions}
          >
            <Icon className="size-4" icon={AtIcon} />
          </ComposerToolButton>
        </>
      }
      tray={
        mentioned.length > 0 ? (
          <MentionTray mentioned={mentioned} onRemove={removeMention} />
        ) : null
      }
      value={text}
    />
  );
};
