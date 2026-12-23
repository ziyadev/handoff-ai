import type { MarkId } from "@handoff/backend/convex/marks/stored";
import {
  LEAD_MARK_ID,
  libraryMark,
  MARK_IDS,
  specOf,
} from "@handoff/backend/convex/marks/stored";
import type { MarkSpec } from "@handoff/backend/convex/marks/types";
import { Cancel01Icon, SparklesIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useEffect, useId, useState } from "react";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { AgentMark } from "#/components/avatars/agent-mark.tsx";
import type { GeneratedMark } from "#/components/avatars/use-generate-mark.ts";
import { useGenerateMark } from "#/components/avatars/use-generate-mark.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { StoredMark } from "#/lib/agent-marks.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";

// The avatar picker of an agent (role or specialist): the current mark on a
// stage where every state can be tried, the library, and Generate, which has
// the workspace's model draw a new one to accept or try again.

const STATES: readonly { label: string; state: MarkState }[] = [
  { state: "idle", label: "Idle" },
  { state: "thinking", label: "Thinking" },
  { state: "working", label: "Working" },
  { state: "question", label: "Question" },
  { state: "waiting", label: "Waiting" },
  { state: "done", label: "Done" },
  { state: "error", label: "Error" },
  { state: "paused", label: "Paused" },
];
const STAGE_SIZE = 88;
const CELL_SIZE = 36;
/** How long the stage stays on each state while nobody picked one. */
const TOUR_STEP_MS = 1900;

/** Walks through the states until someone picks one, then holds it. */
const useTour = () => {
  const [index, setIndex] = useState(0);
  const [isTouring, setIsTouring] = useState(true);
  useEffect(() => {
    if (!isTouring || prefersReducedMotion()) {
      return;
    }
    const timer = setInterval(
      () => setIndex((current) => (current + 1) % STATES.length),
      TOUR_STEP_MS
    );
    return () => clearInterval(timer);
  }, [isTouring]);
  const hold = useCallback((state: MarkState) => {
    setIndex(STATES.findIndex((item) => item.state === state));
    setIsTouring(false);
  }, []);
  return { hold, state: STATES[index]?.state ?? "idle" };
};

const StateChip = ({
  isOn,
  label,
  onPick,
  state,
}: {
  isOn: boolean;
  label: string;
  onPick: (state: MarkState) => void;
  state: MarkState;
}) => {
  const pick = useCallback(() => onPick(state), [onPick, state]);
  return (
    <button
      aria-pressed={isOn}
      className={cn(
        "h-7 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)] max-sm:h-8 max-sm:px-0",
        isOn
          ? "bg-primary text-primary-foreground"
          : "text-fg-2 hover:bg-surface-3 hover:text-foreground"
      )}
      onClick={pick}
      type="button"
    >
      {label}
    </button>
  );
};

/** One mark, large, with a button for each state it can show. */
const MarkStage = ({
  children,
  heldState,
  spec,
}: {
  children: ReactNode;
  /** Shows this state and hides the buttons (while a new one is drawn). */
  heldState?: MarkState;
  spec: MarkSpec;
}) => {
  const { hold, state } = useTour();
  const shown = heldState ?? state;
  return (
    <div className="bg-surface-2 relative overflow-hidden rounded-xl border">
      <div className="flex items-center gap-5 p-5">
        <AgentMark size={STAGE_SIZE} spec={spec} state={shown} />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          {children}
        </div>
      </div>
      <fieldset
        className={cn(
          "border-divider m-0 grid min-w-0 grid-cols-4 gap-1 border-0 border-t p-1.5 sm:flex sm:flex-wrap",
          heldState && "invisible"
        )}
      >
        <legend className="sr-only">Try a state</legend>
        {STATES.map((item) => (
          <StateChip
            isOn={item.state === shown}
            key={item.state}
            label={item.label}
            onPick={hold}
            state={item.state}
          />
        ))}
      </fieldset>
    </div>
  );
};

const MarkOption = ({
  isChecked,
  isReserved = false,
  label,
  mark,
  name,
  onSelect,
}: {
  isChecked: boolean;
  isReserved?: boolean;
  label: string;
  mark: StoredMark;
  name: string;
  onSelect: (mark: StoredMark) => void;
}) => {
  const [isActive, setIsActive] = useState(false);
  const select = useCallback(() => onSelect(mark), [mark, onSelect]);
  const start = useCallback(() => setIsActive(true), []);
  const stop = useCallback(() => setIsActive(false), []);
  return (
    <label
      className={cn(
        "grid aspect-square cursor-pointer place-items-center rounded-lg border transition-colors",
        "has-[:disabled]:cursor-default has-[:focus-visible]:shadow-[0_0_0_2px_var(--ring)]",
        isChecked
          ? "border-foreground bg-surface-2"
          : "hover:bg-surface-2 border-transparent has-[:disabled]:hover:bg-transparent",
        isReserved && "opacity-35"
      )}
      onPointerEnter={isReserved ? undefined : start}
      onPointerLeave={stop}
      title={isReserved ? "Reserved for the lead" : label}
    >
      <input
        aria-label={isReserved ? `${label}, reserved for the lead` : label}
        checked={isChecked}
        className="sr-only"
        disabled={isReserved}
        name={name}
        onBlur={stop}
        onChange={select}
        onFocus={start}
        type="radio"
      />
      <AgentMark
        size={CELL_SIZE}
        spec={specOf(mark)}
        state={isActive ? "working" : "idle"}
      />
    </label>
  );
};

const LIBRARY_MARKS: readonly { id: MarkId; mark: StoredMark; name: string }[] =
  MARK_IDS.map((id) => ({
    id,
    mark: { kind: "library", id },
    name: libraryMark(id).name,
  }));

const markKey = (mark: StoredMark): string =>
  mark.kind === "library" ? mark.id : JSON.stringify(mark.spec);

const MarkGrid = ({
  own,
  onSelect,
  value,
}: {
  onSelect: (mark: StoredMark) => void;
  /** The last mark drawn for this agent, kept as an option. */
  own: StoredMark | null;
  value: StoredMark;
}) => {
  const name = useId();
  const current = markKey(value);
  return (
    <fieldset className="m-0 grid min-w-0 grid-cols-6 gap-1 border-0 p-0 sm:grid-cols-9">
      <legend className="sr-only">Avatar</legend>
      {own ? (
        <MarkOption
          isChecked={markKey(own) === current}
          key="own"
          label="Drawn for this agent"
          mark={own}
          name={name}
          onSelect={onSelect}
        />
      ) : null}
      {LIBRARY_MARKS.map((item) => (
        <MarkOption
          isChecked={item.id === current}
          isReserved={item.id === LEAD_MARK_ID}
          key={item.id}
          label={item.name}
          mark={item.mark}
          name={name}
          onSelect={onSelect}
        />
      ))}
    </fieldset>
  );
};

const Generated = ({
  isDrawing,
  onAccept,
  onDiscard,
  onRetry,
  result,
}: {
  isDrawing: boolean;
  onAccept: () => void;
  onDiscard: () => void;
  onRetry: () => void;
  result: GeneratedMark;
}) => (
  <MarkStage
    heldState={isDrawing ? "thinking" : undefined}
    key={result.key}
    spec={result.spec as MarkSpec}
  >
    <p className="text-md pr-6 font-semibold">
      {isDrawing ? "Drawing another one…" : result.spec.name}
    </p>
    <p className="text-fg-2 text-sm">
      {result.from === "model"
        ? result.spec.why
        : "The model couldn't draw a clean one, so Handoff built this from the name."}
    </p>
    <div className="mt-1 flex flex-wrap gap-2">
      <Button disabled={isDrawing} onClick={onAccept} type="button">
        Use it
      </Button>
      <Button
        disabled={isDrawing}
        onClick={onRetry}
        type="button"
        variant="outline"
      >
        Try again
      </Button>
    </div>
    <Button
      aria-label="Discard"
      className="absolute top-1.5 right-1.5"
      onClick={onDiscard}
      size="icon"
      type="button"
      variant="ghost"
    >
      <Icon icon={Cancel01Icon} />
    </Button>
  </MarkStage>
);

interface MarkPickerProps {
  /** What the agent does, for Generate. */
  description: string;
  name: string;
  onChange: (mark: StoredMark) => void;
  readOnly?: boolean;
  /** The mark the agent wears now (resolved, never missing). */
  value: StoredMark;
}

export const MarkPicker = ({
  description,
  name,
  onChange,
  readOnly = false,
  value,
}: MarkPickerProps) => {
  const { discard, generate, isDrawing, result } = useGenerateMark({
    description,
    name,
  });
  const [own, setOwn] = useState<StoredMark | null>(null);
  if (value.kind === "custom" && !(own && markKey(own) === markKey(value))) {
    setOwn(value);
  }
  const accept = useCallback(() => {
    if (result) {
      onChange({ kind: "custom", spec: result.spec });
      discard();
    }
  }, [discard, onChange, result]);

  const spec = specOf(value);
  if (readOnly) {
    return <MarkStage spec={spec}>{null}</MarkStage>;
  }
  const isNamed = name.trim() !== "";
  return (
    <div className="flex flex-col gap-3">
      <div aria-live="polite">
        {result ? (
          <Generated
            isDrawing={isDrawing}
            onAccept={accept}
            onDiscard={discard}
            onRetry={generate}
            result={result}
          />
        ) : (
          <MarkStage
            heldState={isDrawing ? "thinking" : undefined}
            key={markKey(value)}
            spec={spec}
          >
            <p className="text-md font-semibold">
              {isDrawing ? "Drawing a new one…" : "Not quite right?"}
            </p>
            <p className="text-fg-2 text-sm">
              {isDrawing
                ? "Your model is drawing it. This can take up to a minute."
                : "Pick one below, or have your model draw one for this agent."}
            </p>
            {isDrawing ? (
              <Button
                className="mt-1"
                onClick={discard}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
            ) : (
              <Button
                className="mt-1"
                disabled={!isNamed}
                onClick={generate}
                title={isNamed ? undefined : "Give the agent a name first"}
                type="button"
                variant="outline"
              >
                <Icon icon={SparklesIcon} />
                Generate
              </Button>
            )}
          </MarkStage>
        )}
      </div>
      <MarkGrid onSelect={onChange} own={own} value={value} />
    </div>
  );
};
