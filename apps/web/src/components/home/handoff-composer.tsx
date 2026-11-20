import { Link } from "@tanstack/react-router";
import { InfoIcon, PaperclipIcon, SendHorizontalIcon } from "lucide-react";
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
import {
  HarnessIcon,
  ProviderIcon,
} from "#/components/brand-icons/brand-icon.tsx";
import type { PaletteItem } from "#/components/command-palette.tsx";
import { usePaletteGroups } from "#/components/command-palette.tsx";
import {
  AttachButton,
  AttachmentChip,
  ComposerBody,
  ComposerFooter,
  ComposerFrame,
  ComposerHeader,
  ComposerTextarea,
  ContextChip,
  SendButton,
} from "#/components/composer/composer-frame.tsx";
import type {
  Effort,
  PickerModel,
} from "#/components/composer/model-picker.tsx";
import { ModelPicker } from "#/components/composer/model-picker.tsx";
import type { AttachmentsState } from "#/components/composer/use-attachments.ts";
import { useAttachments } from "#/components/composer/use-attachments.ts";
import { EntityTile } from "#/components/entity-avatars.tsx";
import { matchComposerText } from "#/components/home/composer-matches.ts";
import {
  ComposerResults,
  flattenMatches,
  optionId,
} from "#/components/home/composer-results.tsx";
import type { PickerGroup } from "#/components/home/entity-picker.tsx";
import { EntityPicker } from "#/components/home/entity-picker.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useHomePreferences } from "#/lib/home-preferences.ts";
import type { MockAgent, MockThread } from "#/lib/mock-data.ts";
import { agents, projects, recentThreads } from "#/lib/mock-data.ts";
import {
  getDefaultModel,
  getModelsForHarness,
  harnessIdFromName,
} from "#/lib/models.ts";
import { useActiveWorkspace, useCan } from "#/lib/workspace.ts";

export interface ComposerHandle {
  /** Scrolls the composer into view and focuses it (opens the sheet on phones). */
  focus: () => void;
}

const PHONE_QUERY = "(max-width: 639px)";
/** Brief pending state on send so the button's loading state is visible. */
const SEND_DELAY_MS = 450;
const THREAD_KEY = /\b[A-Z]{2,5}-\d+\b/gu;

const projectGroups: PickerGroup[] = [
  {
    id: "projects",
    options: projects.map((project) => ({
      id: project.id,
      label: project.name,
      icon: <EntityTile color={project.color} label={project.name} />,
    })),
  },
];

const agentGroups: PickerGroup[] = [
  ...new Set(agents.map((agent) => agent.harness)),
].map((harness) => ({
  id: harness,
  heading: harness,
  options: agents
    .filter((agent) => agent.harness === harness)
    .map((agent) => ({
      id: agent.id,
      label: agent.name,
      meta: agent.liveRuns ? `${agent.liveRuns} running` : undefined,
      icon: (
        <HarnessIcon harness={harnessIdFromName(agent.harness)} size={16} />
      ),
    })),
}));

const defaultAgentId =
  agents.find((agent) => agent.status !== "error")?.id ?? "";

const threadsByKey = new Map(
  recentThreads.map((thread) => [thread.key, thread])
);

/** Known threads referenced by key in the text, in order of first mention. */
const referencedThreads = (text: string): MockThread[] => {
  const keys = new Set(text.match(THREAD_KEY) ?? []);
  return [...keys].flatMap((key) => threadsByKey.get(key) ?? []);
};

const openShortcuts = () =>
  window.dispatchEvent(new Event("handoff:open-shortcuts"));

interface ComposerState {
  agentId: string;
  attachments: AttachmentsState;
  effort: Effort;
  modelId: string;
  projectId: string;
  sending: boolean;
  setAgentId: (id: string) => void;
  setEffort: (effort: Effort) => void;
  setModelId: (id: string) => void;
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
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
}

interface ThreadChipProps {
  onRemove: (key: string) => void;
  thread: MockThread;
}

const ThreadChip = ({ onRemove, thread }: ThreadChipProps) => {
  const remove = useCallback(() => onRemove(thread.key), [onRemove, thread]);
  return (
    <ContextChip
      icon={<StatusIcon status={thread.status} />}
      label={thread.title}
      meta={thread.key}
      onRemove={remove}
      removeLabel={`Remove reference to ${thread.key}`}
    />
  );
};

const modelOptions = (agent: MockAgent | undefined): PickerModel[] =>
  agent
    ? getModelsForHarness(harnessIdFromName(agent.harness)).map((model) => ({
        id: model.id,
        label: model.name,
        icon: <ProviderIcon provider={model.provider} size={14} />,
      }))
    : [];

// The hero composer (DESIGN.md 12 Composer): a frame inside a frame. The body
// hands work off and, while typing, shows the ⌘K palette's matches inline.
const ComposerForm = ({
  agentId,
  attachments,
  autoFocus,
  effort,
  mode,
  modelId,
  onFocusComposer,
  onHandOff,
  onLeave,
  projectId,
  sending,
  setAgentId,
  setEffort,
  setModelId,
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
  const agent = agents.find((item) => item.id === agentId);
  const handOffLabel = agent ? "Hand off" : "Save draft";
  const handOffTarget = agent ? `to ${agent.name}` : "as a draft";
  const sendLabel = agent ? `Hand off to ${agent.name}` : "Save draft";
  const models = useMemo(() => modelOptions(agent), [agent]);
  const threads = useMemo(
    () => referencedThreads(text).filter((t) => !hiddenRefs.has(t.key)),
    [hiddenRefs, text]
  );
  const { add, attachments: files, remove } = attachments;
  const headerOpen = files.length > 0 || threads.length > 0;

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

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const pasted = Array.from(event.clipboardData.files);
      if (pasted.length > 0) {
        event.preventDefault();
        add(pasted);
      }
    },
    [add]
  );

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
      } else if (hasText) {
        onHandOff();
      }
    },
    [active, hasText, move, onHandOff, open, select]
  );

  // Options and frame controls keep focus on mousedown, so the textarea's own
  // focus is the dropdown's focus.
  const onFocus = useCallback(() => setFocused(true), []);
  const onBlur = useCallback(() => setFocused(false), []);

  return (
    <div className="relative">
      <ComposerFrame
        className={mode === "sheet" ? "mx-3 mb-3" : undefined}
        onFiles={add}
      >
        <ComposerHeader open={headerOpen}>
          {files.map((file) => (
            <AttachmentChip attachment={file} key={file.id} onRemove={remove} />
          ))}
          {threads.map((thread) => (
            <ThreadChip key={thread.key} onRemove={hideRef} thread={thread} />
          ))}
        </ComposerHeader>
        <ComposerBody>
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
            placeholder="Describe what to hand off… paste or drop files to attach"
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
        </ComposerBody>
        <ComposerFooter>
          <AttachButton onFiles={add} />
          <EntityPicker
            emptyLabel="No project"
            groups={projectGroups}
            label="Project"
            onChange={setProjectId}
            searchPlaceholder="Search projects…"
            value={projectId}
          />
          {agents.length > 0 ? (
            <EntityPicker
              emptyLabel="Choose an agent"
              groups={agentGroups}
              label="Agent"
              onChange={setAgentId}
              searchPlaceholder="Search agents…"
              value={agentId}
            />
          ) : (
            <Link
              className="border-border-strong text-fg-4 hover:text-fg-2 inline-flex h-6.5 items-center rounded-md border-[1.3px] border-dashed px-[7px] text-sm"
              to="/harnesses"
            >
              Connect a harness…
            </Link>
          )}
          {agent && models.length > 0 ? (
            <ModelPicker
              effort={effort}
              heading={agent.harness}
              models={models}
              onEffortChange={setEffort}
              onModelChange={setModelId}
              value={modelId}
            />
          ) : null}
          <span className="ml-auto flex items-center gap-2 pl-2">
            <span className="text-fg-3 flex items-center gap-1 text-xs max-md:hidden">
              <Kbd>↵</Kbd>
              {handOffLabel.toLowerCase()}
              <Kbd className="ml-1.5">⇧↵</Kbd>
              new line
            </span>
            <SendButton
              disabled={!hasText}
              label={sendLabel}
              loading={sending}
              onClick={onHandOff}
            />
          </span>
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
  open: boolean;
}

// Below 640px the composer is a one-line field that opens a bottom sheet, so
// the keyboard never covers the pickers (DESIGN.md 12, 4.2 bottom sheets).
const MobileComposer = ({
  open,
  onOpenChange,
  onHandOff,
  ...state
}: MobileComposerProps) => {
  const openSheet = useCallback(() => onOpenChange(true), [onOpenChange]);
  const closeSheet = useCallback(() => onOpenChange(false), [onOpenChange]);
  const fileCount = state.attachments.attachments.length;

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
        {fileCount > 0 ? (
          <span className="text-fg-2 flex items-center gap-0.5 text-xs tabular-nums">
            <PaperclipIcon className="size-3" />
            {fileCount}
          </span>
        ) : null}
        <span className="bg-primary text-primary-foreground grid size-6.5 place-items-center rounded-full">
          <SendHorizontalIcon className="size-3.5" />
        </span>
      </button>
      <Sheet onOpenChange={onOpenChange} open={open}>
        <SheetContent
          className="max-h-[92vh] gap-0 rounded-t-[14px] p-0"
          side="bottom"
        >
          <SheetHeader className="px-4 pt-3.5 pb-2">
            <SheetTitle className="text-md font-semibold">
              New thread
            </SheetTitle>
            <SheetDescription className="sr-only">
              Describe the work and hand it off to an agent.
            </SheetDescription>
          </SheetHeader>
          <ComposerForm
            {...state}
            autoFocus
            mode="sheet"
            onFocusComposer={openSheet}
            onHandOff={onHandOff}
            onLeave={closeSheet}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
};

interface HandoffComposerProps {
  handle?: Ref<ComposerHandle>;
}

export const HandoffComposer = ({ handle }: HandoffComposerProps) => {
  const { workspace } = useActiveWorkspace();
  const canCreate = useCan("thread:create");
  const [prefs, patchPrefs] = useHomePreferences();
  const [text, setText] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [effort, setEffort] = useState<Effort>("medium");
  // Chosen model per harness, so switching agents keeps each harness's pick.
  const [modelByHarness, setModelByHarness] = useState<Record<string, string>>(
    {}
  );
  const attachments = useAttachments();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const agentId = agents.some((agent) => agent.id === prefs.lastAgentId)
    ? prefs.lastAgentId
    : defaultAgentId;
  const projectId = prefs.lastProjectId;
  const harnessId = harnessIdFromName(
    agents.find((agent) => agent.id === agentId)?.harness ?? ""
  );
  const modelId =
    modelByHarness[harnessId] ?? getDefaultModel(harnessId)?.id ?? "";

  const setAgentId = useCallback(
    (id: string) => patchPrefs({ lastAgentId: id }),
    [patchPrefs]
  );
  const setProjectId = useCallback(
    (id: string) => patchPrefs({ lastProjectId: id }),
    [patchPrefs]
  );
  const setModelId = useCallback(
    (id: string) =>
      setModelByHarness((current) => ({ ...current, [harnessId]: id })),
    [harnessId]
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

  const handOff = useCallback(() => {
    if (text.trim()) {
      setSending(true);
    }
  }, [text]);

  // No threads backend yet: say so, and keep the text and files so nothing is lost.
  useEffect(() => {
    if (!sending) {
      return;
    }
    const timer = window.setTimeout(() => {
      setSending(false);
      toast("Threads backend coming soon", {
        description: "Your text and files are still in the composer.",
      });
    }, SEND_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [sending]);

  // Permissions arrive with the workspace; don't flash the role notice.
  if (!workspace) {
    return <Skeleton className="h-[148px] rounded-2xl" />;
  }

  if (!canCreate) {
    return (
      <Alert variant="info">
        <InfoIcon />
        <AlertDescription className="text-foreground">
          Your role can't create threads. Ask an admin.
        </AlertDescription>
      </Alert>
    );
  }

  const state: ComposerState = {
    agentId,
    attachments,
    effort,
    modelId,
    projectId,
    sending,
    setAgentId,
    setEffort,
    setModelId,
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
          onHandOff={handOff}
          textareaRef={textareaRef}
        />
      </div>
      <MobileComposer
        {...state}
        onHandOff={handOff}
        onOpenChange={setSheetOpen}
        open={sheetOpen}
      />
    </div>
  );
};
