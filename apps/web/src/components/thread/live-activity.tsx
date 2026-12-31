import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import {
  AgentOrb,
  ORB_MODE_LABELS,
  orbModeFor,
} from "#/components/thread/agent-orb.tsx";
import { PresenceRow, ROW_EXIT_MS } from "#/components/thread/presence-row.tsx";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import type { Typer } from "#/components/thread/typing-presence.ts";
import type { PresenceTiming } from "#/components/thread/use-presence-transition.ts";
import {
  useHeldValue,
  usePresenceTransition,
} from "#/components/thread/use-presence-transition.ts";
import {
  FoldChevron,
  formatElapsed,
  openTurns,
  stepCount,
  turnKey,
  useNow,
  useToggle,
  WorkStepList,
} from "#/components/thread/work-steps.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import type {
  AgentParticipant,
  LivePhase,
  LiveState,
  TurnWork,
} from "#/lib/thread-types.ts";
import {
  drawnTypingRows,
  lingeringWriters,
  showsPendingRow,
  WRITING_LINGER_MS,
} from "#/lib/timeline-rows.ts";

/** Screen readers hear a new step at most this often. */
const ANNOUNCE_EVERY_MS = 4000;
const MAX_COMMAND_CHARS = 48;
/** An orchestrator row appears only once its step has lasted this long. */
const ROW_SHOW_AFTER_MS = 450;
/** Once shown, a row stays at least this long. */
const ROW_MIN_VISIBLE_MS = 700;
/** Each step label stays at least this long before the next replaces it. */
const LABEL_HOLD_MS = 600;
/** Human typing shows at once, but doesn't blink out between keystrokes. */
const TYPER_MIN_VISIBLE_MS = 400;
/** A running step this old shows its own time next to its label. */
export const LONG_STEP_MS = 10_000;

/**
 * How long the running step has run, once that is long (LONG_STEP_MS): a
 * slow page or a browser call shows it is still on it, not stuck unseen.
 * Undefined while the step is short or nothing runs.
 */
export const longStepMs = (
  work: Pick<TurnWork, "steps"> | undefined,
  now: number
): number | undefined => {
  const running = [...(work?.steps ?? [])]
    .reverse()
    .find((step) => step.endedAt === undefined);
  if (!running) {
    return;
  }
  const ran = now - running.startedAt;
  return ran >= LONG_STEP_MS ? ran : undefined;
};

/** A turn whose only step is this never gets a row. */
const WRAPPING_UP = /^Wrapping up/u;

interface LiveRow {
  agent: AgentParticipant;
  /** The viewer just asked it something: shown at once. */
  asked: boolean;
  live: LiveState;
}

const agentTiming: PresenceTiming<LiveRow> = {
  canShow: ({ live }) => !WRAPPING_UP.test(live.label),
  exitMs: ROW_EXIT_MS,
  minVisibleMs: ROW_MIN_VISIBLE_MS,
  showAfterMs: ({ asked }) => (asked ? 0 : ROW_SHOW_AFTER_MS),
};

const typerTiming: PresenceTiming<Typer> = {
  exitMs: ROW_EXIT_MS,
  minVisibleMs: TYPER_MIN_VISIBLE_MS,
  showAfterMs: 0,
};

const NOBODY: ReadonlyMap<string, number> = new Map();

const labelKey = (live: LiveState) => `${live.phase}:${live.label}`;

/** Orchestrators whose backend `live` step has appeared during their current turn. */
const liveSeen = new Set<string>();

/**
 * What an orchestrator is doing mid-turn. Uses the backend's `live` step
 * (`agentLive` rows via api.threads.liveFor / liveForWorkspace).
 * Only until the backend reports one, a working orchestrator whose activity
 * reads "Thinking" is shown as thinking, timed from its own
 * `activityStartedAt`. Once `live` has been seen for a turn the fallback
 * stays off, so "Wrapping up" never falls back to a stale "Thinking".
 */
export const liveOf = (agent: AgentParticipant): LiveState | undefined => {
  if (agent.kind !== "orchestrator") {
    return;
  }
  // A step outlives its turn only by accident (a missed clear): once the agent
  // is no longer working (done, waiting on approval, paused) nothing is live.
  if (agent.status !== "working") {
    liveSeen.delete(agent.id);
    return;
  }
  if (agent.live) {
    liveSeen.add(agent.id);
    return agent.live;
  }
  if (
    agent.activity === "Thinking" &&
    agent.activityStartedAt !== undefined &&
    !liveSeen.has(agent.id)
  ) {
    return {
      at: agent.activityStartedAt,
      label: "Thinking",
      phase: "thinking",
      step: 0,
    };
  }
};

/** The orchestrators that are mid-turn, lead first as the thread orders them. */
export const liveAgents = (agents: readonly AgentParticipant[]) =>
  agents.filter((agent) => liveOf(agent) !== undefined);

/** Follows `value`, but changes at most once per `ms`. */
const useThrottled = (value: string, ms: number) => {
  const [shown, setShown] = useState(value);
  const changedAt = useRef(0);
  useEffect(() => {
    if (value === shown) {
      return;
    }
    const wait = Math.max(0, changedAt.current + ms - Date.now());
    const timer = window.setTimeout(() => {
      changedAt.current = Date.now();
      setShown(value);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [ms, shown, value]);
  return shown;
};

const DOT_DELAYS = ["0ms", "160ms", "320ms"] as const;

/** Phase indicator: dots for writing, a ring for a tool, a soft dot while thinking. */
export const LiveIndicator = ({
  className,
  phase,
}: {
  className?: string;
  phase: LivePhase;
}) => {
  if (phase === "writing") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "text-fg-3 inline-flex items-center gap-[3px]",
          className
        )}
      >
        {DOT_DELAYS.map((delay) => (
          <span
            className="live-dot size-[5px] rounded-full bg-current"
            key={delay}
            style={{ animationDelay: delay }}
          />
        ))}
      </span>
    );
  }
  if (phase === "tool") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "live-spin text-fg-3 inline-block size-3 shrink-0 rounded-full border-[1.5px] border-current border-r-transparent",
          className
        )}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-st-progress live-dot size-1.5 shrink-0 rounded-full",
        className
      )}
    />
  );
};

/**
 * The step's label; it cross-fades when the label changes, and sweeps while
 * thinking (or always, with `shimmer`).
 */
export const LiveLabel = ({
  className,
  live,
  shimmer = false,
  still = false,
}: {
  className?: string;
  live: Pick<LiveState, "label" | "phase">;
  shimmer?: boolean;
  /** Already on screen in this place (it took over from the thinking row): no fade in. */
  still?: boolean;
}) => (
  <span
    className={cn(
      !still && "animate-in fade-in-0 duration-200",
      "min-w-0 truncate",
      (shimmer || live.phase === "thinking") && "live-sweep",
      className
    )}
    key={live.label}
  >
    {live.label}
  </span>
);

/** Indicator + label on one line, for the agents panel. */
export const LiveStatus = ({ live }: { live: LiveState }) => (
  <span className="flex min-w-0 items-center gap-1.5">
    <LiveIndicator phase={live.phase} />
    <LiveLabel live={live} />
  </span>
);

/** "Handoff: Designing the app" for assistive tech (its newest step). */
const sentence = (agent: AgentParticipant, live: LiveState) =>
  `${agent.name}: ${live.label}`;

/**
 * An orchestrator mid-turn, as one quiet line: its orb in the avatar's place,
 * what it is doing right now (its newest real step: "Designing the app",
 * shimmering) and how long it has worked. The line is a fold, closed until
 * someone opens it: then every step so far shows under it. An open fold is
 * kept for that turn only (openTurns); the next turn starts closed again.
 */
const TypingRow = ({
  agent,
  live: latest,
  tookOver,
}: {
  agent: AgentParticipant;
  live: LiveState;
  /** It replaced the thinking row in place: its first label doesn't fade in. */
  tookOver: boolean;
}) => {
  const live = useHeldValue(latest, labelKey, LABEL_HOLD_MS);
  // Only the label it took over with stays still; the next ones fade in.
  const [stillLabel, setStillLabel] = useState(
    tookOver ? live.label : undefined
  );
  if (stillLabel !== undefined && live.label !== stillLabel) {
    setStillLabel(undefined);
  }
  const mode = orbModeFor(live);
  const { work } = latest;
  const now = useNow(true);
  const since = work?.startedAt ?? live.at;
  const [open, toggle] = useToggle(openTurns, turnKey(agent.id, since));
  const listId = useId();
  const foldable = work !== undefined && work.total > 0;
  const stepMs = longStepMs(work, now);
  const step = (
    <>
      <span className="text-fg-2 flex min-w-0 text-sm" data-slot="agent-step">
        <LiveLabel live={live} shimmer still={live.label === stillLabel} />
        {stepMs === undefined ? null : (
          <span
            className="text-fg-3 shrink-0 pl-1.5 tabular-nums"
            data-slot="agent-step-time"
          >
            · {formatElapsed(stepMs)}
          </span>
        )}
      </span>
      <span className="text-fg-4 shrink-0 text-xs tabular-nums">
        {formatElapsed(now - since)}
      </span>
    </>
  );
  return (
    <div data-open={foldable && open} data-slot="agent-typing">
      <div className="flex h-8 min-w-0 items-center gap-2.5">
        <AgentOrb agent={agent} mode={mode} />
        <span className="shrink-0 text-sm font-semibold">{agent.name}</span>
        {foldable ? (
          <button
            aria-controls={listId}
            aria-expanded={open}
            className="hover:bg-surface-2 -mx-1.5 flex h-7 min-w-0 items-center gap-2 rounded-md px-1.5 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
            data-slot="steps-toggle"
            onClick={toggle}
            type="button"
          >
            {step}
            <span className="sr-only">, {stepCount(work.total)}</span>
            <FoldChevron open={open} />
          </button>
        ) : (
          step
        )}
      </div>
      {foldable ? (
        <Collapse className="pl-[34px]" id={listId} open={open}>
          <WorkStepList now={now} work={work} />
        </Collapse>
      ) : null}
    </div>
  );
};

/** "Dana is typing…": another member writing in the composer. */
const HumanTypingRow = ({ typer }: { typer: Typer }) => (
  <div aria-hidden="true" className="flex h-8 items-center gap-2.5">
    <ParticipantAvatar participant={typer.person} size={24} />
    <span className="text-sm font-semibold">{typer.person.name}</span>
    <span className="text-fg-2 flex min-w-0 items-center gap-1.5 text-sm">
      <LiveIndicator phase="writing" />
      <span>is typing…</span>
    </span>
  </div>
);

/**
 * The agents whose reply is streaming in, or just stopped (lingeringWriters):
 * one row speaks for each, the reply's own. Only a turn that is on counts
 * (liveOf): a finished reply's draft left on the agent's live row is posted
 * already. And an agent asked again since it last wrote (`asked`, a
 * follow-up) speaks with its new turn's row, not the old reply's.
 */
const useWriters = (
  agents: readonly AgentParticipant[],
  asked: ReadonlyMap<string, number>
): Set<string> => {
  const lastWriting = useRef(new Map<string, number>());
  const [, recheck] = useState(0);
  const writingNow = agents
    .filter((agent) => liveOf(agent)?.draft)
    .map((agent) => agent.id);
  const writers = lingeringWriters(lastWriting.current, writingNow, Date.now());
  for (const [id, askedAt] of asked) {
    const wrote = lastWriting.current.get(id);
    if (!writingNow.includes(id) && wrote !== undefined && wrote < askedAt) {
      lastWriting.current.delete(id);
      writers.delete(id);
    }
  }
  const lingering = writers.size > 0;
  useEffect(() => {
    if (!lingering) {
      return;
    }
    const timer = window.setInterval(
      () => recheck((count) => count + 1),
      WRITING_LINGER_MS / 4
    );
    return () => window.clearInterval(timer);
  }, [lingering]);
  return writers;
};

/**
 * Whether the agent's reply row speaks for it now: its words are streaming
 * (a draft while it writes), or just landed (lingering). A draft that stays
 * up while it goes on to run a tool doesn't hide what it's doing.
 */
const replySpeaks = (
  agent: AgentParticipant,
  writing: ReadonlySet<string>
): boolean => {
  const live = liveOf(agent);
  if (live?.draft) {
    // Only a tool running (its step written after the draft) shows beside
    // it: a step still saying "Thinking" is just older than the draft.
    return live.phase !== "tool";
  }
  return writing.has(agent.id);
};

const agentItems = (
  agents: readonly AgentParticipant[],
  asked: ReadonlyMap<string, number>,
  writing: ReadonlySet<string>
) => {
  const items: { key: string; value: LiveRow }[] = [];
  for (const agent of agents) {
    const askedAt = asked.get(agent.id);
    const live =
      liveOf(agent) ??
      (askedAt === undefined
        ? undefined
        : {
            at: askedAt,
            label: ORB_MODE_LABELS.working,
            phase: "thinking" as const,
            step: 0,
          });
    // A reply streaming in shows as its own row in the timeline instead,
    // also while it lands and its turn wraps up.
    if (live && !replySpeaks(agent, writing)) {
      items.push({
        key: agent.id,
        value: { agent, asked: askedAt !== undefined, live },
      });
    }
  }
  return items;
};

/**
 * Bottom of the timeline: one compact row per member typing and per
 * orchestrator mid-turn, like a chat typing indicator. The slot is always one
 * row tall, so the first row appearing or clearing never moves the timeline
 * above it. An orchestrator row waits ROW_SHOW_AFTER_MS before appearing (so
 * a blip never renders), unless the viewer just wrote to it, stays
 * ROW_MIN_VISIBLE_MS, and fades out with its last label; human typing rows
 * appear at once. When its reply starts, the row leaves at once: the reply
 * begins in the same place (thread-timeline.tsx).
 *
 * `pending` (a chat's thinking row, the message just sent) holds the slot
 * until a live row or the reply speaks for whoever answers, so nothing
 * blinks out while a turn starts or a row waits out its delay; the row that
 * takes over appears in its place without an entrance of its own.
 */
export const TypingRows = ({
  agents,
  asked = NOBODY,
  only,
  pending,
  typers = [],
}: {
  agents: readonly AgentParticipant[];
  /** Agents the viewer just wrote to, with when (use-asked-agents.ts). */
  asked?: ReadonlyMap<string, number>;
  /**
   * The only agents whose rows may show (a chat: whoever answers it now).
   * Any other row leaves at once, without lingering: the one that handed
   * the chat over never shows next to the new speaker.
   */
  only?: ReadonlySet<string>;
  /** Shown while nobody's row is up yet (the chat's thinking row). */
  pending?: ReactNode;
  /** Other members typing now (never the viewer). */
  typers?: readonly Typer[];
}) => {
  const writing = useWriters(agents, asked);
  const liveItems = agentItems(agents, asked, writing);
  const agentRows = usePresenceTransition(
    liveItems,
    liveItems
      .map(({ key, value: { live } }) => `${key}|${labelKey(live)}|${live.at}`)
      .join(","),
    agentTiming
  );
  const speaking = new Set(
    agents
      .filter((agent) => replySpeaks(agent, writing))
      .map((agent) => agent.id)
  );
  const drawn = drawnTypingRows(agentRows, speaking, only);
  const showPending = showsPendingRow(
    pending !== undefined && pending !== null,
    drawn,
    speaking.size
  );
  // Whether the thinking row was on screen at the last commit: a row that
  // first draws now takes its place, so it skips its entrance.
  const [pendingUp, setPendingUp] = useState(false);
  useEffect(() => setPendingUp(showPending), [showPending]);
  const typerItems = typers.map((typer) => ({
    key: typer.person.id,
    value: typer,
  }));
  const typerRows = usePresenceTransition(
    typerItems,
    typerItems.map(({ key }) => key).join(","),
    typerTiming
  );
  const spoken = useThrottled(
    [
      ...typerRows
        .filter((row) => row.state === "shown")
        .map((row) => `${row.value.person.name} is typing`),
      ...drawn
        .filter((row) => row.state === "shown")
        .map((row) => sentence(row.value.agent, row.value.live)),
      // A streaming reply's bubble is hidden from screen readers; say it here.
      ...agents
        .filter((agent) => liveOf(agent)?.draft)
        .map(
          (agent) => `${agent.name}: ${ORB_MODE_LABELS.composing.toLowerCase()}`
        ),
    ].join(". "),
    ANNOUNCE_EVERY_MS
  );
  return (
    <div className="flex min-h-8 flex-col justify-end">
      {typerRows.map((row) => (
        <PresenceRow key={row.key} state={row.state}>
          <HumanTypingRow typer={row.value} />
        </PresenceRow>
      ))}
      {drawn.map((row) => (
        <PresenceRow appear={!pendingUp} key={row.key} state={row.state}>
          <TypingRow
            agent={row.value.agent}
            live={row.value.live}
            tookOver={pendingUp}
          />
        </PresenceRow>
      ))}
      {showPending ? pending : null}
      <p aria-atomic="true" aria-live="polite" className="sr-only">
        {spoken}
      </p>
    </div>
  );
};

/** Three small dots and "typing", for a thread row in a list. */
export const TypingHint = ({ names }: { names: string }) => (
  <span className="text-fg-3 flex shrink-0 items-center gap-1.5 text-xs">
    <LiveIndicator phase="writing" />
    <span>typing</span>
    <span className="sr-only">{names} is working</span>
  </span>
);

const truncate = (text: string) =>
  text.length > MAX_COMMAND_CHARS
    ? `${text.slice(0, MAX_COMMAND_CHARS - 1)}…`
    : text;

interface TranscriptRow {
  command?: string;
  tool?: string;
  type: string;
}

/** Harness tools that keep the agent's own to-do list (TodoWrite, TaskUpdate, write_todos…). */
const TODO_TOOL = /todo|^task(?:create|update|list|get)$/iu;

/** A transcript item as one live line: "Running `bun test`", "Thinking", "Writing". */
const describeItem = (row: TranscriptRow): string | undefined => {
  switch (row.type) {
    case "tool-call": {
      if (row.tool && TODO_TOOL.test(row.tool)) {
        return "Updating its checklist";
      }
      const what = (row.command || row.tool || "")
        .replaceAll(/\s+/gu, " ")
        .trim();
      return what ? `Running \`${truncate(what)}\`` : "Running a tool";
    }
    case "thought":
      return "Thinking";
    case "message":
      return "Writing";
    default:
      return;
  }
};

/** The newest item that says what the worker is doing (results are skipped). */
const latestLine = (rows: readonly TranscriptRow[] | undefined) => {
  for (let index = (rows?.length ?? 0) - 1; index >= 0; index -= 1) {
    const line = rows ? describeItem(rows[index]) : undefined;
    if (line) {
      return line;
    }
  }
};

/**
 * A running worker's latest transcript action. Reads the worker's own
 * `api.sessions.get` (shared with its open session sheet) and keeps only the
 * one line, so it re-renders only when that line changes.
 */
export const WorkerLiveLine = ({
  fallback,
  sessionId,
}: {
  fallback: string;
  sessionId: string;
}) => {
  const { data: line } = useQuery({
    ...convexQuery(api.sessions.get, {
      sessionId: sessionId as Id<"sessions">,
    }),
    select: (data) => latestLine(data?.items),
  });
  const text = line ?? fallback;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <LiveIndicator phase="tool" />
      <span
        className="animate-in fade-in-0 min-w-0 truncate duration-200"
        key={text}
      >
        {text}
      </span>
    </span>
  );
};
