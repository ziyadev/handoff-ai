import type { LivePhase, TurnWork, WorkStep } from "./threadModel";
import { clipLine } from "./threadModel";

// A turn's steps as people watching the chat see them: "Thinking", then
// "Designing the app", "Saving records ×3", "Writing a message". Built only
// from what really happens in the model's stream (reasoning and text deltas,
// a tool call starting to stream, a tool starting and ending), never from
// what the model says it will do. Each tool's label comes from its own
// definition (`activityOf`), so a new tool gets one without a word list.
// Pure module; orchestratorAgent.ts feeds it and writes `snapshot()` to the
// agent's live row (agentLive.ts), then to `turnWork` when the turn ends.

/** Steps kept on the live row and the finished turn (the newest). */
export const WORK_STEPS_MAX = 24;
export const WORK_LABEL_MAX = 60;
export const THINKING_STEP_LABEL = "Thinking";
export const WRITING_STEP_LABEL = "Writing";
/** A turn's last thinking step shorter than this is left out of its summary. */
const TRAILING_THINK_MS = 1500;

/** Where a tool's own progress label lives in its definition. */
export interface ToolActivity {
  metadata?: unknown;
}

const WORD_BREAK = /[_\-\s]+/gu;
const CAMEL_BREAK = /(?<lower>[a-z0-9])(?<upper>[A-Z])/gu;
/** An MCP tool's server prefix ("github__list_prs"). */
const SERVER_PREFIX = /^.*__/u;

/** "list_app_templates" → "List app templates"; "" → "Working". */
export const humanizeToolName = (name: string): string => {
  const words = name
    .replace(SERVER_PREFIX, "")
    .replace(CAMEL_BREAK, "$<lower> $<upper>")
    .replace(WORD_BREAK, " ")
    .trim()
    .toLowerCase();
  if (!words) {
    return "Working";
  }
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

/** The `metadata.activity` a tool definition declares, if any. */
export const declaredActivity = (
  tool: ToolActivity | undefined
): string | undefined => {
  const metadata = tool?.metadata;
  if (typeof metadata !== "object" || metadata === null) {
    return;
  }
  const { activity } = metadata as Record<string, unknown>;
  return typeof activity === "string" && activity.trim()
    ? activity.trim()
    : undefined;
};

/**
 * A tool's step label: what a caller-specific labeller says (argument-aware,
 * e.g. "Delegating to @fixer"), else the label its definition declares
 * (`metadata.activity`), else its own name in words.
 */
export const activityOf = (
  name: string,
  tool: ToolActivity | undefined,
  specific?: string
): string =>
  clipLine(
    specific ?? declaredActivity(tool) ?? humanizeToolName(name),
    WORK_LABEL_MAX
  );

interface StepState extends WorkStep {
  /** Tool calls of this step still running. */
  running: Set<string>;
  /** The tool name a tool step is for (back-to-back calls fold into it). */
  tool?: string;
}

/** The few fields of a stream chunk (ai's TextStreamPart) the steps read. */
export interface ProgressChunk {
  id?: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  type: string;
}

/** A tool that answered `{ ok: false }` or "Refused: …" did not do its job. */
export const refusedOutput = (output: unknown): boolean => {
  if (typeof output === "string") {
    return output.startsWith("Refused:");
  }
  return (
    typeof output === "object" &&
    output !== null &&
    (output as { ok?: unknown }).ok === false
  );
};

/** How a tool call's label is worked out (orchestratorAgent.ts). */
export type LabelFor = (name: string, input: unknown) => string;

/**
 * One turn's step list. Feed it the stream's events; `onChange` runs after
 * every change (throttle the writes there). Steps only close for real
 * reasons: the next step starts, a tool ends, the model step finishes.
 */
export const createTurnProgress = (options: {
  labelFor: LabelFor;
  now?: () => number;
  onChange?: () => void;
  /** Tools that never show as a step (a turn ending with `wait`). */
  quiet?: ReadonlySet<string>;
}) => {
  const now = options.now ?? Date.now;
  const quiet = options.quiet ?? new Set<string>();
  const startedAt = now();
  const steps: StepState[] = [];
  /** Tool call id → its step. */
  const calls = new Map<string, StepState>();
  let finished = false;
  const changed = () => options.onChange?.();
  const last = () => steps.at(-1);
  /** Ends a step that has no running calls. */
  const close = (step: StepState | undefined, at: number) => {
    if (step && step.endedAt === undefined && step.running.size === 0) {
      step.endedAt = at;
    }
  };
  const push = (step: Omit<StepState, "running" | "startedAt">) => {
    const at = now();
    close(last(), at);
    const next: StepState = { ...step, startedAt: at, running: new Set() };
    steps.push(next);
    return next;
  };
  /** A thinking or writing stretch: one step until something else starts. */
  const stretch = (phase: LivePhase, label: string) => {
    if (finished) {
      return;
    }
    const current = last();
    if (current?.phase === phase && current.endedAt === undefined) {
      return;
    }
    // Text or thinking while a tool runs (parallel calls) doesn't end it.
    if (current && current.running.size > 0) {
      return;
    }
    push({ label, phase });
    changed();
  };
  const startCall = (id: string, name: string, input: unknown) => {
    if (finished || quiet.has(name)) {
      return;
    }
    const existing = calls.get(id);
    if (existing) {
      // Its arguments are in now: a sharper label (only for a lone call).
      const label = options.labelFor(name, input);
      if (existing.count === undefined && existing.label !== label) {
        existing.label = label;
        changed();
      }
      return;
    }
    const label = options.labelFor(name, input);
    const current = last();
    let step: StepState;
    if (
      current?.phase === "tool" &&
      current.tool === name &&
      current.label === label
    ) {
      // "Saving records" again: one step, counted.
      step = current;
      step.count = (step.count ?? 1) + 1;
      step.endedAt = undefined;
    } else {
      step = push({
        label,
        phase: name === "post_message" ? "writing" : "tool",
        tool: name,
      });
    }
    step.running.add(id);
    calls.set(id, step);
    changed();
  };
  const endCall = (id: string, failed: boolean) => {
    const step = calls.get(id);
    if (!step?.running.has(id)) {
      return;
    }
    step.running.delete(id);
    if (failed) {
      step.failed = true;
    }
    close(step, now());
    changed();
  };
  const thinking = () => stretch("thinking", THINKING_STEP_LABEL);
  const writing = () => stretch("writing", WRITING_STEP_LABEL);
  return {
    /** A reasoning delta arrived. */
    thinking,
    /** A text delta arrived (the reply or narration streaming). */
    writing,
    /** One chunk of the model stream (streamText's onChunk). */
    chunk: (chunk: ProgressChunk) => {
      switch (chunk.type) {
        case "reasoning-delta":
          thinking();
          return;
        case "text-delta":
          if (chunk.text?.trim()) {
            writing();
          }
          return;
        case "tool-input-start":
          if (chunk.id && chunk.toolName) {
            startCall(chunk.id, chunk.toolName, undefined);
          }
          return;
        case "tool-result":
        case "tool-error":
          if (chunk.toolCallId) {
            endCall(chunk.toolCallId, chunk.type === "tool-error");
          }
          return;
        default:
          return;
      }
    },
    /** streamText's onToolExecutionStart: a tool runs, with its input. */
    onToolExecutionStart: ({
      toolCall,
    }: {
      toolCall: { input: unknown; toolCallId: string; toolName: string };
    }) => startCall(toolCall.toolCallId, toolCall.toolName, toolCall.input),
    /** streamText's onToolExecutionEnd: it returned (or threw). */
    onToolExecutionEnd: ({
      toolCall,
      toolOutput,
    }: {
      toolCall: { toolCallId: string };
      toolOutput: { output?: unknown; type: string };
    }) =>
      endCall(
        toolCall.toolCallId,
        toolOutput.type === "tool-error" ||
          (toolOutput.type === "tool-result" &&
            refusedOutput(toolOutput.output))
      ),
    /** A tool call started streaming in (its input isn't complete yet). */
    toolInput: (id: string, name: string) => startCall(id, name, undefined),
    /** A tool is about to run, with its full input. */
    toolStart: startCall,
    /** A tool finished (or returned an error). */
    toolEnd: endCall,
    /**
     * The tool now running says what it does ("Merging the pull request"):
     * the newest running tool step takes that label.
     */
    relabel: (label: string): boolean => {
      const step = [...steps]
        .reverse()
        .find((item) => item.running.size > 0 && item.phase === "tool");
      if (!step) {
        return false;
      }
      const clipped = clipLine(label, WORK_LABEL_MAX);
      if (step.count === undefined && step.label !== clipped) {
        step.label = clipped;
        changed();
      }
      return true;
    },
    /** A model step ended: its tools are done, whatever was reported. */
    stepDone: () => {
      const at = now();
      let any = false;
      for (const step of steps) {
        if (step.endedAt === undefined) {
          step.running.clear();
          step.endedAt = at;
          any = true;
        }
      }
      calls.clear();
      if (any) {
        changed();
      }
    },
    /** The turn ended: everything closes, later events are ignored. */
    finish: () => {
      const at = now();
      for (const step of steps) {
        step.running.clear();
        step.endedAt ??= at;
      }
      // A last blink of thinking before the turn ends (on its way to
      // `wait`) did nothing anyone needs to see.
      const tail = last();
      if (
        steps.length > 1 &&
        tail?.phase === "thinking" &&
        (tail.endedAt ?? at) - tail.startedAt < TRAILING_THINK_MS
      ) {
        steps.pop();
      }
      finished = true;
      return at;
    },
    /** The latest step, for the one live line. */
    latest: ():
      | { label: string; phase: LivePhase; running: boolean }
      | undefined => {
      const step = last();
      return step
        ? {
            label: step.label,
            phase: step.phase,
            running: step.endedAt === undefined,
          }
        : undefined;
    },
    /** Whether any step was a tool doing something (not only thinking or writing). */
    didWork: () => steps.some((step) => step.phase === "tool"),
    snapshot: (): TurnWork => ({
      startedAt,
      total: steps.length,
      steps: steps.slice(-WORK_STEPS_MAX).map((step) => ({
        label: step.label,
        phase: step.phase,
        startedAt: step.startedAt,
        ...(step.endedAt === undefined ? {} : { endedAt: step.endedAt }),
        ...(step.count === undefined ? {} : { count: step.count }),
        ...(step.failed ? { failed: true } : {}),
      })),
    }),
  };
};

export type TurnProgress = ReturnType<typeof createTurnProgress>;
