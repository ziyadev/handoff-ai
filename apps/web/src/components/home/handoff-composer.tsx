import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CornerDownLeftIcon, InfoIcon, SendHorizontalIcon } from "lucide-react";
import type {
  ChangeEvent,
  KeyboardEvent,
  MouseEvent,
  Ref,
  RefObject,
} from "react";
import {
  useCallback,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import type { PaletteItem } from "#/components/command-palette.tsx";
import { usePaletteGroups } from "#/components/command-palette.tsx";
import { AgentAvatar, EntityTile } from "#/components/entity-avatars.tsx";
import { matchComposerText } from "#/components/home/composer-matches.ts";
import {
  ComposerResults,
  flattenMatches,
  optionId,
} from "#/components/home/composer-results.tsx";
import type { PickerGroup } from "#/components/home/entity-picker.tsx";
import { EntityPicker } from "#/components/home/entity-picker.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { useHomePreferences } from "#/lib/home-preferences.ts";
import type { MockAgent } from "#/lib/mock-data.ts";
import { agents, harnessHue, projects } from "#/lib/mock-data.ts";
import { useActiveWorkspace, useCan } from "#/lib/workspace.ts";

export interface ComposerHandle {
  /** Scrolls the composer into view and focuses it (opens the sheet on phones). */
  focus: () => void;
}

const PHONE_QUERY = "(max-width: 639px)";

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

const agentLabel = (agent: MockAgent) => `${agent.name} · ${agent.harness}`;

const agentGroups: PickerGroup[] = [
  ...new Set(agents.map((agent) => agent.harness)),
].map((harness) => ({
  id: harness,
  heading: harness,
  options: agents
    .filter((agent) => agent.harness === harness)
    .map((agent) => ({
      id: agent.id,
      label: agentLabel(agent),
      meta: agent.liveRuns ? `${agent.liveRuns} running` : undefined,
      icon: (
        <AgentAvatar
          hue={harnessHue[agent.harness]}
          size={18}
          status={agent.status}
        />
      ),
    })),
}));

const defaultAgentId =
  agents.find((agent) => agent.status !== "error")?.id ?? "";

// Keeps focus in the textarea when a button is clicked.
const keepFocus = (event: MouseEvent) => event.preventDefault();

const openShortcuts = () =>
  window.dispatchEvent(new Event("handoff:open-shortcuts"));

interface ComposerState {
  agentId: string;
  projectId: string;
  setAgentId: (id: string) => void;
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

// The hero composer (DESIGN.md 12): one field that hands work off and, while
// typing, shows the ⌘K palette's matches inline. Enter defaults to Hand off.
const ComposerForm = ({
  agentId,
  autoFocus,
  mode,
  onFocusComposer,
  onHandOff,
  onLeave,
  projectId,
  setAgentId,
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
  const hasText = text.trim().length > 0;
  const open = focused && hasText && !dismissed;
  // The hand-off row is the default; arrows move from there and wrap.
  const active = Math.min(activeIndex, handOffIndex);
  const canHandOff = Boolean(agentId);
  const agent = agents.find((item) => item.id === agentId);
  const handOffLabel = canHandOff ? "Hand off" : "Save draft";
  const handOffTarget = agent ? `to ${agent.name}` : "as a draft";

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
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (open) {
          select(active);
        } else if (hasText) {
          onHandOff();
        }
      }
    },
    [active, hasText, move, onHandOff, open, select]
  );

  // Options and the Hand off button keep focus on mousedown, so the textarea's
  // own focus is the dropdown's focus.
  const onFocus = useCallback(() => setFocused(true), []);
  const onBlur = useCallback(() => setFocused(false), []);

  return (
    <div className="relative">
      <div
        className={cn(
          "bg-background transition-[border-color,box-shadow]",
          mode === "inline" &&
            "border-input focus-within:border-ring rounded-xl border focus-within:shadow-[0_0_0_3px_var(--brand-soft)]"
        )}
      >
        <div className="relative px-3.5 pt-3">
          <Textarea
            aria-activedescendant={open ? optionId(listId, active) : undefined}
            aria-autocomplete="list"
            aria-controls={open ? listId : undefined}
            aria-expanded={open}
            aria-label="Describe what to hand off, or search"
            autoFocus={autoFocus}
            className="text-md md:text-md placeholder:text-fg-3 max-h-[160px] min-h-[44px] resize-none rounded-none border-0 bg-transparent p-0 pr-8 leading-[1.45] shadow-none focus-visible:ring-0 dark:bg-transparent"
            onBlur={onBlur}
            onChange={onChange}
            onFocus={onFocus}
            onKeyDown={onKeyDown}
            placeholder="Describe what to hand off…"
            ref={textareaRef}
            role="combobox"
            rows={1}
            value={text}
          />
          {mode === "inline" && !hasText && !focused ? (
            <Kbd className="absolute top-3 right-3.5">C</Kbd>
          ) : null}
        </div>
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
        <div className="flex flex-wrap items-center gap-1 px-2.5 pt-1.5 pb-2">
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
          <Button
            className="ml-auto"
            disabled={!hasText}
            onClick={onHandOff}
            onMouseDown={keepFocus}
          >
            {handOffLabel}
            <Kbd className="text-primary-foreground/70 min-w-0 border-0 bg-transparent px-0">
              <CornerDownLeftIcon />
            </Kbd>
          </Button>
        </div>
      </div>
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

  return (
    <div className="sm:hidden">
      <button
        className="border-input bg-background text-fg-3 flex h-9 w-full items-center gap-2 rounded-md border px-2.5 text-left text-base"
        onClick={openSheet}
        type="button"
      >
        <span className="min-w-0 flex-1 truncate">
          {state.text.trim() || "Describe what to hand off…"}
        </span>
        <SendHorizontalIcon className="text-fg-4 size-3.5" />
      </button>
      <Sheet onOpenChange={onOpenChange} open={open}>
        <SheetContent
          className="max-h-[92vh] gap-0 rounded-t-[14px] p-0"
          side="bottom"
        >
          <SheetHeader className="px-4 pt-3.5 pb-1">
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const agentId = agents.some((agent) => agent.id === prefs.lastAgentId)
    ? prefs.lastAgentId
    : defaultAgentId;
  const projectId = prefs.lastProjectId;
  const setAgentId = useCallback(
    (id: string) => patchPrefs({ lastAgentId: id }),
    [patchPrefs]
  );
  const setProjectId = useCallback(
    (id: string) => patchPrefs({ lastProjectId: id }),
    [patchPrefs]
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

  // No threads backend yet: say so, and keep the text so nothing is lost.
  const handOff = useCallback(() => {
    if (!text.trim()) {
      return;
    }
    toast("Threads backend coming soon", {
      description: "Your text is still in the composer.",
    });
  }, [text]);

  // Permissions arrive with the workspace; don't flash the role notice.
  if (!workspace) {
    return <Skeleton className="h-[98px] rounded-xl" />;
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
    projectId,
    setAgentId,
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
