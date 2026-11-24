import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import {
  DEFAULT_REASONING_EFFORT,
  TITLE_MAX,
} from "@handoff/backend/convex/threadModel";
import { orchestratorDefaultMode } from "@handoff/backend/convex/threadPermissions";
import {
  ArchiveIcon,
  ArrowUp02Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type {
  ChangeEvent,
  ClipboardEvent,
  KeyboardEvent,
  Ref,
  RefObject,
} from "react";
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
import { ProviderIcon } from "#/components/brand-icons/brand-icon.tsx";
import type { PaletteItem } from "#/components/command-palette.tsx";
import { usePaletteGroups } from "#/components/command-palette.tsx";
import { ComposerStrip } from "#/components/composer/chat-composer.tsx";
import {
  AttachButton,
  AttachmentChip,
  ComposerFooter,
  ComposerFrame,
  ComposerHeader,
  ComposerSubmit,
  ComposerTextarea,
  ComposerTrayChip,
  keepFocus,
} from "#/components/composer/composer-frame.tsx";
import type {
  Effort,
  PickerModel,
} from "#/components/composer/model-picker.tsx";
import { ModelPicker } from "#/components/composer/model-picker.tsx";
import type { AttachmentsState } from "#/components/composer/use-attachments.ts";
import { useAttachments } from "#/components/composer/use-attachments.ts";
import { matchComposerText } from "#/components/home/composer-matches.ts";
import {
  ComposerResults,
  flattenMatches,
  optionId,
} from "#/components/home/composer-results.tsx";
import type { PickerGroup } from "#/components/home/entity-picker.tsx";
import { EntityPicker } from "#/components/home/entity-picker.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { RepoTile } from "#/components/repositories/repo-parts.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import type { NewThreadStatus } from "#/components/threads/new-thread-dialog.tsx";
import type { ThreadPriority } from "#/components/threads/priority.tsx";
import { PriorityPicker } from "#/components/threads/priority.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { useHomePreferences } from "#/lib/home-preferences.ts";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { useAgentRoles, useOrchestrators } from "#/lib/team.ts";
import type { OrchestratorView } from "#/lib/team-types.ts";
import type { OrchestratorModelOption, ThreadListRow } from "#/lib/threads.ts";
import {
  listStatusGlyph,
  orchestratorModelsQuery,
  providerIconId,
  threadErrorMessage,
  threadListQuery,
  threadParam,
  toListStatus,
} from "#/lib/threads.ts";
import { useActiveWorkspace, useCan } from "#/lib/workspace.ts";

/** A target picked from a link (`/dashboard?compose=1&orchestrator=<slug>`). */
export interface ComposerPreset {
  /** Orchestrator slug (the lead or a specialist that takes hand-offs). */
  orchestrator?: string;
  /** Agent role slug: preselects the orchestrator that owns the role. */
  role?: string;
}

export interface ComposerHandle {
  /** Scrolls the composer into view and focuses it (opens the sheet on phones). */
  focus: () => void;
}

const PHONE_QUERY = "(max-width: 639px)";
const THREAD_KEY = /\b[A-Z]{2,5}-\d+\b/gu;
const WHITESPACE = /\s+/gu;
/** Titles come from the first line, cut at a word near this length. */
const TITLE_SOFT_MAX = Math.min(TITLE_MAX, 120);
/** Picker value for "let Handoff pick a repository". */
const AUTO_REPO = "";
/** Picker glyph size (matches the orchestrator avatars). */
const REPO_ICON_SIZE = 16;
const EFFORT_UNAVAILABLE = "This model runs without an effort level.";
const PILL_LINK_CLASS =
  "border-border-strong text-fg-4 hover:text-fg-2 inline-flex h-6.5 items-center rounded-md border-[1.3px] border-dashed px-[7px] text-sm";

const EMPTY_THREADS: ThreadListRow[] = [];
const EMPTY_MODELS: OrchestratorModelOption[] = [];
const EMPTY_REPOS: Repository[] = [];

/** Thread title from the composer text: its first line, trimmed to fit. */
const titleFrom = (text: string): string => {
  const firstLine =
    text
      .split("\n")
      .map((line) => line.replace(WHITESPACE, " ").trim())
      .find((line) => line.length > 0) ?? "";
  if (firstLine.length <= TITLE_SOFT_MAX) {
    return firstLine;
  }
  const cut = firstLine.slice(0, TITLE_SOFT_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > TITLE_SOFT_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

interface HandOffPick {
  effort: Effort;
  model: OrchestratorModelOption | undefined;
  orchestrator: OrchestratorView | undefined;
  /** Picked in the composer; undefined = the lead's default mode. */
  permissionMode: PermissionMode | undefined;
  priority: ThreadPriority;
  repositoryId: string;
  /** `backlog` parks the thread: nobody is woken until it moves out. */
  status: NewThreadStatus;
}

/**
 * `api.threads.create` args from the composer. The whole text is the brief
 * (the creator's first message) unless the title already says all of it.
 * The picked orchestrator (the lead, or a specialist that gets it as a
 * hand-off) runs on the picked model; effort only for models that take one.
 */
const threadArgs = (
  text: string,
  pick: HandOffPick,
  attachmentIds: Id<"threadAttachments">[]
) => {
  const trimmed = text.trim();
  const title = titleFrom(trimmed);
  const {
    effort,
    model,
    orchestrator,
    permissionMode,
    priority,
    repositoryId,
    status,
  } = pick;
  return {
    title,
    brief: trimmed === title ? "" : trimmed,
    repositoryId:
      repositoryId === AUTO_REPO
        ? undefined
        : (repositoryId as Id<"repositories">),
    orchestratorId: orchestrator?._id,
    modelId: model?.id,
    effort: model?.supportsEffort ? effort : undefined,
    permissionMode,
    attachmentIds: attachmentIds.length > 0 ? attachmentIds : undefined,
    status,
    priority,
  };
};

/** Orchestrators the lead can route to: the lead plus open specialists. */
const handoffTargets = (orchestrators: readonly OrchestratorView[]) =>
  orchestrators.filter((item) => item.isLead || item.acceptsHandoffs);

const orchestratorGroups = (
  orchestrators: readonly OrchestratorView[]
): PickerGroup[] => {
  const toOption = (item: OrchestratorView) => ({
    id: item._id,
    label: item.name,
    meta: item.status === "paused" ? "Paused" : undefined,
    icon: (
      <OrchestratorAvatar icon={item.icon} isLead={item.isLead} size={16} />
    ),
  });
  const lead = orchestrators.filter((item) => item.isLead);
  const specialists = orchestrators.filter((item) => !item.isLead);
  return [
    { id: "lead", heading: "Lead", options: lead.map(toOption) },
    {
      id: "specialists",
      heading: "Specialists",
      options: specialists.map(toOption),
    },
  ].filter((group) => group.options.length > 0);
};

const repositoryGroups = (
  repositories: readonly Repository[]
): PickerGroup[] => [
  {
    id: "auto",
    options: [
      {
        id: AUTO_REPO,
        label: "Let Handoff pick",
        icon: <LeadAvatar size={REPO_ICON_SIZE} />,
      },
    ],
  },
  {
    id: "repositories",
    heading: "Repositories",
    options: repositories.map((repo) => ({
      id: repo._id,
      label: repo.fullName,
      icon: <RepoTile className="rounded-[5px]" size={REPO_ICON_SIZE} />,
    })),
  },
];

const modelOptions = (
  models: readonly OrchestratorModelOption[]
): PickerModel[] =>
  models.map((model) => ({
    id: model.id,
    label: model.label,
    hint: model.isDefault ? "Default" : undefined,
    icon: <ProviderIcon provider={providerIconId(model.provider)} size={14} />,
  }));

/** Known threads referenced by key in the text, in order of first mention. */
const referencedThreads = (
  text: string,
  byKey: ReadonlyMap<string, ThreadListRow>
): ThreadListRow[] => {
  const keys = new Set(text.match(THREAD_KEY) ?? []);
  return [...keys].flatMap((key) => byKey.get(key) ?? []);
};

const openShortcuts = () =>
  window.dispatchEvent(new Event("handoff:open-shortcuts"));

interface ComposerData {
  models: readonly OrchestratorModelOption[];
  orchestrators: readonly OrchestratorView[];
  orchestratorsPending: boolean;
  repositories: readonly Repository[];
  reposPending: boolean;
  threadsByKey: ReadonlyMap<string, ThreadListRow>;
}

interface ComposerState {
  agentId: string;
  /** Files uploading / uploaded for the new thread's brief. */
  attachments: AttachmentsState;
  data: ComposerData;
  /** The lead's default mode (what the thread gets unless one is picked). */
  defaultPermissionMode: PermissionMode;
  effort: Effort;
  modelId: string;
  /** What the new thread will enforce (picked, else the lead's default). */
  permissionMode: PermissionMode;
  /** True when a mode was picked (the thread overrides the default). */
  permissionModeOverridden: boolean;
  priority: ThreadPriority;
  projectId: string;
  sending: boolean;
  setAgentId: (id: string) => void;
  setEffort: (effort: Effort) => void;
  setModelId: (id: string) => void;
  setPermissionMode: (mode: PermissionMode | null) => void;
  setPriority: (priority: ThreadPriority) => void;
  setProjectId: (id: string) => void;
  setText: (text: string) => void;
  text: string;
}

interface ComposerFormProps extends ComposerState {
  autoFocus?: boolean;
  mode: "inline" | "sheet";
  onFocusComposer: () => void;
  onHandOff: () => void;
  onLeave?: () => void;
  onSaveToBacklog: () => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
}

interface ThreadChipProps {
  onRemove: (key: string) => void;
  thread: ThreadListRow;
}

const ThreadChip = ({ onRemove, thread }: ThreadChipProps) => {
  const remove = useCallback(() => onRemove(thread.key), [onRemove, thread]);
  return (
    <ComposerTrayChip
      icon={
        <StatusIcon
          className="size-3.5"
          status={
            listStatusGlyph[toListStatus(thread.status, thread.attention)]
          }
        />
      }
      label={`${thread.key} ${thread.title}`}
      onRemove={remove}
      removeLabel={`Remove reference to ${thread.key}`}
    />
  );
};

const PillSkeleton = () => <Skeleton className="h-6.5 w-24 rounded-md" />;

interface RepositoryPickerProps {
  data: ComposerData;
  onChange: (id: string) => void;
  value: string;
}

const RepositoryPicker = ({ data, onChange, value }: RepositoryPickerProps) => {
  const groups = useMemo(
    () => repositoryGroups(data.repositories),
    [data.repositories]
  );
  if (data.reposPending) {
    return <PillSkeleton />;
  }
  if (data.repositories.length === 0) {
    return (
      <Link className={PILL_LINK_CLASS} to="/settings/repositories">
        Connect a repository…
      </Link>
    );
  }
  return (
    <EntityPicker
      emptyLabel="Let Handoff pick"
      groups={groups}
      label="Repository"
      onChange={onChange}
      searchPlaceholder="Search repositories…"
      value={value}
    />
  );
};

interface OrchestratorPickerProps {
  data: ComposerData;
  onChange: (id: string) => void;
  value: string;
}

const OrchestratorPicker = ({
  data,
  onChange,
  value,
}: OrchestratorPickerProps) => {
  const groups = useMemo(
    () => orchestratorGroups(data.orchestrators),
    [data.orchestrators]
  );
  if (data.orchestratorsPending) {
    return <PillSkeleton />;
  }
  if (data.orchestrators.length === 0) {
    return (
      <Link className={PILL_LINK_CLASS} to="/settings/orchestrators">
        Set up an orchestrator…
      </Link>
    );
  }
  return (
    <EntityPicker
      emptyLabel="Choose an orchestrator"
      groups={groups}
      label="Orchestrator"
      onChange={onChange}
      searchPlaceholder="Search orchestrators…"
      value={value}
    />
  );
};

const BACKLOG_NEEDS_LEAD =
  "Backlog threads start with the lead. Pick the lead, or hand it off now.";

/**
 * Parks the thread in Backlog instead of handing it off. A specialist can't
 * take a backlog thread (the backend refuses), so it's off while one is picked.
 */
const BacklogButton = ({
  disabled,
  needsLead,
  onClick,
}: {
  disabled: boolean;
  needsLead: boolean;
  onClick: () => void;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      {/* The span keeps the tooltip on hover while the button is disabled. */}
      <span className="inline-flex">
        <Button
          disabled={disabled || needsLead}
          onClick={onClick}
          onMouseDown={keepFocus}
          size="sm"
          variant="ghost"
        >
          <Icon icon={ArchiveIcon} />
          <span className="max-md:sr-only">Save to backlog</span>
        </Button>
      </span>
    </TooltipTrigger>
    <TooltipContent>
      {needsLead
        ? BACKLOG_NEEDS_LEAD
        : "Park it in Backlog; nobody starts until it moves out"}
    </TooltipContent>
  </Tooltip>
);

// The hero composer (DESIGN.md 12 Composer): the shared elevated card. The
// card holds what defines the task (text, repository, orchestrator, send); the
// docked footer strip holds secondary settings (permission mode, model) and
// the key hint; referenced threads dock above as a tray. While typing, the
// card shows the ⌘K palette's matches inline.
const ComposerForm = ({
  agentId,
  attachments,
  autoFocus,
  data,
  defaultPermissionMode,
  effort,
  mode,
  modelId,
  onFocusComposer,
  onHandOff,
  onLeave,
  onSaveToBacklog,
  permissionMode,
  permissionModeOverridden,
  priority,
  projectId,
  sending,
  setAgentId,
  setEffort,
  setModelId,
  setPermissionMode,
  setPriority,
  setProjectId,
  setText,
  text,
  textareaRef,
}: ComposerFormProps) => {
  const listId = useId();
  const groups = usePaletteGroups({
    onNewThread: onFocusComposer,
    onOpenShortcuts: openShortcuts,
  });
  const matches = useMemo(
    () => matchComposerText(groups, text),
    [groups, text]
  );
  const options = useMemo(() => flattenMatches(matches), [matches]);
  const handOffIndex = options.length;
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hiddenRefs, setHiddenRefs] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const hasText = text.trim().length > 0;
  const open = focused && hasText && !dismissed;
  // The hand-off row is the default; arrows move from there and wrap.
  const active = Math.min(activeIndex, handOffIndex);
  const orchestrator = data.orchestrators.find((item) => item._id === agentId);
  const handOffLabel = "Hand off";
  const handOffTarget = orchestrator ? `to ${orchestrator.name}` : "to Handoff";
  const sendLabel = orchestrator
    ? `Hand off to ${orchestrator.name}`
    : "Hand off";
  const models = useMemo(() => modelOptions(data.models), [data.models]);
  const selectedModel = data.models.find((model) => model.id === modelId);
  const threads = useMemo(
    () =>
      referencedThreads(text, data.threadsByKey).filter(
        (thread) => !hiddenRefs.has(thread.key)
      ),
    [data.threadsByKey, hiddenRefs, text]
  );
  const headerOpen = threads.length > 0;

  const hideRef = useCallback(
    (key: string) => setHiddenRefs((current) => new Set(current).add(key)),
    []
  );

  const runItem = useCallback(
    (item: PaletteItem) => {
      setText("");
      onLeave?.();
      textareaRef?.current?.blur();
      item.run();
    },
    [onLeave, setText, textareaRef]
  );

  const select = useCallback(
    (index: number) => {
      const item = options[index];
      if (item) {
        runItem(item);
        return;
      }
      onHandOff();
    },
    [onHandOff, options, runItem]
  );

  const onChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setText(event.target.value);
      setDismissed(false);
      setActiveIndex(Number.MAX_SAFE_INTEGER);
    },
    [setText]
  );

  // Pasted files (screenshots) attach; pasted text still goes through.
  const addFiles = attachments.add;
  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = Array.from(event.clipboardData.files);
      const hasPlainText = event.clipboardData.getData("text/plain").length > 0;
      if (files.length > 0 && !hasPlainText) {
        event.preventDefault();
        addFiles(files);
      }
    },
    [addFiles]
  );
  const hasFiles = attachments.attachments.length > 0;
  const filesBlock = attachments.uploading || attachments.failed;

  const move = useCallback(
    (step: number) => {
      const count = handOffIndex + 1;
      setActiveIndex((current) => {
        const from = Math.min(current, handOffIndex);
        return (from + step + count) % count;
      });
    },
    [handOffIndex]
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (open) {
          setDismissed(true);
        } else {
          event.currentTarget.blur();
        }
        return;
      }
      if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        move(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (event.key !== "Enter" || event.shiftKey) {
        return;
      }
      event.preventDefault();
      // ⌘↵ / Ctrl↵ always hands off, even with another row highlighted.
      const forceHandOff = event.metaKey || event.ctrlKey;
      if (open && !forceHandOff) {
        select(active);
      } else if (hasText && !filesBlock) {
        onHandOff();
      }
    },
    [active, filesBlock, hasText, move, onHandOff, open, select]
  );

  // Options and frame controls keep focus on mousedown, so the textarea's own
  // focus is the dropdown's focus.
  const onFocus = useCallback(() => setFocused(true), []);
  const onBlur = useCallback(() => setFocused(false), []);

  return (
    <div className="relative">
      <ComposerFrame
        className={mode === "sheet" ? "mx-3 mb-3" : undefined}
        footer={
          <ComposerStrip
            action={handOffLabel.toLowerCase()}
            onPermissionModeChange={setPermissionMode}
            permissionMode={permissionMode}
            permissionModeDefault={defaultPermissionMode}
            permissionModeOverridden={permissionModeOverridden}
          >
            {orchestrator && models.length > 0 ? (
              <ModelPicker
                effort={effort}
                effortUnavailable={
                  selectedModel?.supportsEffort === false
                    ? EFFORT_UNAVAILABLE
                    : undefined
                }
                heading={`${orchestrator.name} model`}
                models={models}
                onEffortChange={setEffort}
                onModelChange={setModelId}
                value={modelId}
              />
            ) : null}
          </ComposerStrip>
        }
        onFiles={attachments.add}
        tray={
          headerOpen ? (
            <>
              <span className="text-fg-4 shrink-0">Linked</span>
              <ul
                aria-label="Referenced threads"
                className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden"
              >
                {threads.map((thread) => (
                  <ThreadChip
                    key={thread.key}
                    onRemove={hideRef}
                    thread={thread}
                  />
                ))}
              </ul>
            </>
          ) : null
        }
      >
        <ComposerHeader className="px-2.5 pt-2.5 pb-0" open={hasFiles}>
          {attachments.attachments.map((attachment) => (
            <AttachmentChip
              attachment={attachment}
              key={attachment.id}
              onRemove={attachments.remove}
            />
          ))}
        </ComposerHeader>
        <ComposerTextarea
          aria-activedescendant={open ? optionId(listId, active) : undefined}
          aria-autocomplete="list"
          aria-controls={open ? listId : undefined}
          aria-expanded={open}
          aria-label="Describe what to hand off, or search"
          autoFocus={autoFocus}
          onBlur={onBlur}
          onChange={onChange}
          onFocus={onFocus}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder="Describe what to hand off… the first line becomes the title"
          readOnly={sending}
          ref={textareaRef}
          role="combobox"
          value={text}
        />
        {mode === "sheet" && open ? (
          <ComposerResults
            activeIndex={active}
            groups={matches}
            handOffLabel={handOffLabel}
            handOffTarget={handOffTarget}
            id={listId}
            mode="sheet"
            onActivate={setActiveIndex}
            onSelect={select}
            text={text}
          />
        ) : null}
        <ComposerFooter className="gap-0.5 px-2 pt-0.5 pb-2">
          <AttachButton onFiles={attachments.add} />
          <RepositoryPicker
            data={data}
            onChange={setProjectId}
            value={projectId}
          />
          <OrchestratorPicker
            data={data}
            onChange={setAgentId}
            value={agentId}
          />
          <PriorityPicker
            onChange={setPriority}
            onMouseDown={keepFocus}
            value={priority}
          />
          <ComposerSubmit
            action={handOffLabel.toLowerCase()}
            disabled={!hasText || sending || filesBlock}
            hint={
              <BacklogButton
                disabled={!hasText || sending || filesBlock}
                needsLead={orchestrator !== undefined && !orchestrator.isLead}
                onClick={onSaveToBacklog}
              />
            }
            label={sendLabel}
            loading={sending}
            onClick={onHandOff}
          />
        </ComposerFooter>
      </ComposerFrame>
      {mode === "inline" && open ? (
        <ComposerResults
          activeIndex={active}
          groups={matches}
          handOffLabel={handOffLabel}
          handOffTarget={handOffTarget}
          id={listId}
          mode="inline"
          onActivate={setActiveIndex}
          onSelect={select}
          text={text}
        />
      ) : null}
    </div>
  );
};

interface MobileComposerProps extends ComposerState {
  onHandOff: () => void;
  onOpenChange: (open: boolean) => void;
  onSaveToBacklog: () => void;
  open: boolean;
}

// Below 640px the composer is a one-line field that opens a bottom sheet, so
// the keyboard never covers the pickers (DESIGN.md 12, 4.2 bottom sheets).
const MobileComposer = ({
  open,
  onOpenChange,
  onHandOff,
  onSaveToBacklog,
  ...state
}: MobileComposerProps) => {
  const openSheet = useCallback(() => onOpenChange(true), [onOpenChange]);
  const closeSheet = useCallback(() => onOpenChange(false), [onOpenChange]);

  return (
    <div className="sm:hidden">
      <button
        className="border-border bg-surface-2 text-fg-3 flex h-10 w-full items-center gap-2 rounded-2xl border px-3 text-left text-base"
        onClick={openSheet}
        type="button"
      >
        <span className="min-w-0 flex-1 truncate">
          {state.text.trim() || "Describe what to hand off…"}
        </span>
        <span className="bg-primary text-primary-foreground grid size-6.5 place-items-center rounded-full">
          <Icon className="size-3.5" icon={ArrowUp02Icon} />
        </span>
      </button>
      <Sheet onOpenChange={onOpenChange} open={open}>
        <SheetContent
          className="max-h-[92vh] gap-0 rounded-t-2xl p-0"
          side="bottom"
        >
          <SheetHeader className="px-4 pt-3.5 pb-2">
            <SheetTitle className="text-md font-semibold">
              New thread
            </SheetTitle>
            <SheetDescription className="sr-only">
              Describe the work and hand it off to an orchestrator.
            </SheetDescription>
          </SheetHeader>
          <ComposerForm
            {...state}
            autoFocus
            mode="sheet"
            onFocusComposer={openSheet}
            onHandOff={onHandOff}
            onLeave={closeSheet}
            onSaveToBacklog={onSaveToBacklog}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
};

/** Live pickers' data: orchestrators, repositories, models, known threads. */
const useComposerData = (): ComposerData => {
  const { orchestrators, isPending: orchestratorsPending } = useOrchestrators();
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const { data: models } = useQuery(orchestratorModelsQuery);
  const { data: threads } = useQuery(threadListQuery);
  const targets = useMemo(() => handoffTargets(orchestrators), [orchestrators]);
  const threadsByKey = useMemo(
    () =>
      new Map((threads ?? EMPTY_THREADS).map((thread) => [thread.key, thread])),
    [threads]
  );
  return {
    models: models ?? EMPTY_MODELS,
    orchestrators: targets,
    orchestratorsPending,
    repositories: overview?.repositories ?? EMPTY_REPOS,
    reposPending: overview === undefined,
    threadsByKey,
  };
};

/**
 * The orchestrator id a preset points at: the named one, or the role's owner.
 * Undefined when it isn't a hand-off target (then the current pick stays).
 */
const presetTarget = (
  preset: ComposerPreset,
  targets: readonly OrchestratorView[],
  roles: ReturnType<typeof useAgentRoles>["roles"]
): string | undefined => {
  if (preset.orchestrator) {
    return targets.find((item) => item.slug === preset.orchestrator)?._id;
  }
  const role = roles.find((item) => item.slug === preset.role);
  return targets.find((item) => item._id === role?.orchestratorId)?._id;
};

/** Applies a link's preset once its orchestrators (and roles) have loaded. */
const usePreset = (
  preset: ComposerPreset | undefined,
  data: ComposerData,
  select: (id: string) => void
) => {
  const { roles, isPending: rolesPending } = useAgentRoles();
  const applied = useRef<ComposerPreset | undefined>(undefined);
  useEffect(() => {
    const waiting =
      data.orchestratorsPending || (preset?.role !== undefined && rolesPending);
    if (!preset || applied.current === preset || waiting) {
      return;
    }
    applied.current = preset;
    const id = presetTarget(preset, data.orchestrators, roles);
    if (id) {
      select(id);
    }
  }, [
    data.orchestrators,
    data.orchestratorsPending,
    preset,
    roles,
    rolesPending,
    select,
  ]);
};

interface HandoffComposerProps {
  handle?: Ref<ComposerHandle>;
  /** Preselects an orchestrator (from `?compose=1&orchestrator=` / `&role=`). */
  preset?: ComposerPreset;
}

export const HandoffComposer = ({ handle, preset }: HandoffComposerProps) => {
  const { workspace } = useActiveWorkspace();
  const canCreate = useCan("thread:create");
  const navigate = useNavigate();
  const create = useMutation(api.threads.create);
  const data = useComposerData();
  const attachments = useAttachments();
  const [prefs, patchPrefs] = useHomePreferences();
  const [text, setText] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  // Orchestrators have no effort setting; the runtime default applies.
  const [effort, setEffort] = useState<Effort>(DEFAULT_REASONING_EFFORT);
  // Unset until picked: the thread then follows the lead's default mode.
  const [pickedMode, setPickedMode] = useState<PermissionMode>();
  const [priority, setPriority] = useState<ThreadPriority>("none");
  const setPermissionMode = useCallback(
    (mode: PermissionMode | null) => setPickedMode(mode ?? undefined),
    []
  );
  // Chosen model per orchestrator, so switching keeps each one's pick.
  const [modelByOrchestrator, setModelByOrchestrator] = useState<
    Record<string, string>
  >({});
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Stored ids are device-local; only trust them while they still exist.
  const lead = data.orchestrators.find((item) => item.isLead);
  const orchestrator =
    data.orchestrators.find((item) => item._id === prefs.lastAgentId) ?? lead;
  const agentId = orchestrator?._id ?? "";
  const defaultPermissionMode = orchestratorDefaultMode(lead ?? null);
  const permissionMode = pickedMode ?? defaultPermissionMode;
  const projectId = data.repositories.some(
    (repo) => repo._id === prefs.lastProjectId
  )
    ? prefs.lastProjectId
    : AUTO_REPO;
  const modelId =
    modelByOrchestrator[agentId] ??
    orchestrator?.modelId ??
    data.models.find((model) => model.isDefault)?.id ??
    "";

  const setAgentId = useCallback(
    (id: string) => patchPrefs({ lastAgentId: id }),
    [patchPrefs]
  );
  const setProjectId = useCallback(
    (id: string) => patchPrefs({ lastProjectId: id }),
    [patchPrefs]
  );
  usePreset(preset, data, setAgentId);
  const setModelId = useCallback(
    (id: string) =>
      setModelByOrchestrator((current) => ({ ...current, [agentId]: id })),
    [agentId]
  );

  const focus = useCallback(() => {
    if (window.matchMedia(PHONE_QUERY).matches) {
      setSheetOpen(true);
      return;
    }
    wrapperRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    textareaRef.current?.focus({ preventScroll: true });
  }, []);

  useImperativeHandle(handle, () => ({ focus }), [focus]);

  // api.threads.create: the text becomes the title (+ brief), the picked
  // orchestrator wakes to plan it, then we open the new thread. "Save to
  // backlog" parks it instead (nobody wakes) and stays here. On failure the
  // text stays so nothing is lost.
  const handOff = useCallback(
    async (status: NewThreadStatus) => {
      if (
        !text.trim() ||
        sendingRef.current ||
        attachments.uploading ||
        attachments.failed
      ) {
        return;
      }
      sendingRef.current = true;
      setSending(true);
      let key: string;
      try {
        ({ key } = await create(
          threadArgs(
            text,
            {
              effort,
              model: data.models.find((model) => model.id === modelId),
              orchestrator,
              permissionMode: pickedMode,
              priority,
              repositoryId: projectId,
              status,
            },
            attachments.attachmentIds
          )
        ));
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't hand this off. Try again.")
        );
        return;
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
      setText("");
      setPriority("none");
      attachments.clear();
      setSheetOpen(false);
      const target = {
        to: "/threads/$threadId",
        params: { threadId: threadParam(key) },
      } as const;
      if (status === "backlog") {
        toast.success(`Saved ${key} to Backlog`, {
          description: "Nobody starts on it until it moves out of Backlog.",
          action: { label: "Open", onClick: () => navigate(target) },
        });
        return;
      }
      toast.success(`Opened ${key}`, {
        description: `${orchestrator?.name ?? "Handoff"} is planning the work.`,
      });
      await navigate(target);
    },
    [
      attachments,
      create,
      data.models,
      effort,
      modelId,
      navigate,
      orchestrator,
      pickedMode,
      priority,
      projectId,
      text,
    ]
  );

  const onHandOff = useCallback(() => {
    handOff("todo").catch(() => undefined);
  }, [handOff]);
  const onSaveToBacklog = useCallback(() => {
    handOff("backlog").catch(() => undefined);
  }, [handOff]);

  // Permissions arrive with the workspace; don't flash the role notice.
  if (!workspace) {
    return <Skeleton className="h-[148px] rounded-2xl" />;
  }

  if (!canCreate) {
    return (
      <Alert variant="info">
        <Icon icon={InformationCircleIcon} />
        <AlertDescription className="text-foreground">
          Your role can't create threads. Ask an admin.
        </AlertDescription>
      </Alert>
    );
  }

  const state: ComposerState = {
    agentId,
    attachments,
    data,
    defaultPermissionMode,
    effort,
    modelId,
    permissionMode,
    permissionModeOverridden: pickedMode !== undefined,
    priority,
    projectId,
    sending,
    setAgentId,
    setEffort,
    setModelId,
    setPermissionMode,
    setPriority,
    setProjectId,
    setText,
    text,
  };

  return (
    <div className="scroll-mt-4" ref={wrapperRef}>
      <div className="max-sm:hidden">
        <ComposerForm
          {...state}
          mode="inline"
          onFocusComposer={focus}
          onHandOff={onHandOff}
          onSaveToBacklog={onSaveToBacklog}
          textareaRef={textareaRef}
        />
      </div>
      <MobileComposer
        {...state}
        onHandOff={onHandOff}
        onOpenChange={setSheetOpen}
        onSaveToBacklog={onSaveToBacklog}
        open={sheetOpen}
      />
    </div>
  );
};
