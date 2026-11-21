import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { ParticipantAvatar } from "#/components/thread/thread-parts.tsx";
import type { Typer } from "#/components/thread/typing-presence.ts";
import type {
  PresenceState,
  PresenceTiming,
} from "#/components/thread/use-presence-transition.ts";
import {
  useHeldValue,
  usePresenceTransition,
} from "#/components/thread/use-presence-transition.ts";
import type {
  AgentParticipant,
  LivePhase,
  LiveState,
} from "#/lib/thread-types.ts";

const SECOND_MS = 1000;
/** Screen readers hear a new step at most this often. */
const ANNOUNCE_EVERY_MS = 4000;
/** Quiet until a step has run this long. */
const SHOW_ELAPSED_AFTER_S = 5;
/** A step this long reads "taking longer than usual" instead of a counter. */
const LONG_STEP_AFTER_S = 60;
const MAX_COMMAND_CHARS = 48;
/** An orchestrator row appears only once its step has lasted this long. */
const ROW_SHOW_AFTER_MS = 450;
/** Once shown, a row stays at least this long. */
const ROW_MIN_VISIBLE_MS = 700;
/** Exit fade + collapse; matches `duration-180` on PresenceRow. */
const ROW_EXIT_MS = 180;
/** Each step label stays at least this long before the next replaces it. */
const LABEL_HOLD_MS = 600;
/** Human typing shows at once, but doesn't blink out between keystrokes. */
const TYPER_MIN_VISIBLE_MS = 400;
/** A turn whose only step is this never gets a row. */
const WRAPPING_UP = /^Wrapping up/u;

interface LiveRow {
  agent: AgentParticipant;
  live: LiveState;
}

const agentTiming: PresenceTiming<LiveRow> = {
  canShow: ({ live }) => !WRAPPING_UP.test(live.label),
  exitMs: ROW_EXIT_MS,
  minVisibleMs: ROW_MIN_VISIBLE_MS,
  showAfterMs: ROW_SHOW_AFTER_MS,
};

const typerTiming: PresenceTiming<Typer> = {
  exitMs: ROW_EXIT_MS,
  minVisibleMs: TYPER_MIN_VISIBLE_MS,
  showAfterMs: 0,
};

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

/** Ticks once a second while mounted; seconds since `since`. */
const useElapsedSeconds = (since: number) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => window.clearInterval(timer);
  }, []);
  return Math.max(0, Math.floor((now - since) / SECOND_MS));
};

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

/** The step's label; it cross-fades when the label changes, and sweeps while thinking. */
export const LiveLabel = ({
  className,
  live,
}: {
  className?: string;
  live: LiveState;
}) => (
  <span
    className={cn(
      "animate-in fade-in-0 min-w-0 truncate duration-200",
      live.phase === "thinking" && "live-sweep",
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

/** "Handoff is delegating to @fixer" for assistive tech. */
const sentence = (agent: AgentParticipant, live: LiveState) =>
  `${agent.name} is ${live.label.charAt(0).toLowerCase()}${live.label.slice(1)}`;

const secondaryText = (seconds: number): string | undefined => {
  if (seconds > LONG_STEP_AFTER_S) {
    return "taking longer than usual";
  }
  if (seconds >= SHOW_ELAPSED_AFTER_S) {
    return `${seconds}s`;
  }
};

/**
 * Fades and grows a row in on mount, and fades and collapses it while
 * exiting, so rows coming and going never snap the layout. Reduced motion
 * shortens the transition globally (styles.css).
 */
const PresenceRow = ({
  children,
  state,
}: {
  children: ReactNode;
  state: PresenceState;
}) => (
  <div
    aria-hidden="true"
    className={cn(
      "grid transition-[grid-template-rows,opacity] duration-180 ease-(--ease-out-quint) starting:grid-rows-[0fr] starting:opacity-0",
      state === "exiting"
        ? "grid-rows-[0fr] opacity-0"
        : "grid-rows-[1fr] opacity-100"
    )}
  >
    <div className="min-h-0 overflow-hidden">{children}</div>
  </div>
);

const TypingRow = ({
  agent,
  live: latest,
}: {
  agent: AgentParticipant;
  live: LiveState;
}) => {
  const live = useHeldValue(latest, labelKey, LABEL_HOLD_MS);
  const seconds = useElapsedSeconds(live.at);
  const secondary = secondaryText(seconds);
  return (
    <div className="flex h-8 items-center gap-2.5">
      <ParticipantAvatar participant={agent} size={24} />
      <span className="text-sm font-semibold">{agent.name}</span>
      <span className="text-fg-2 flex min-w-0 items-center gap-1.5 text-sm">
        <LiveIndicator phase={live.phase} />
        <LiveLabel live={live} />
        {secondary ? (
          <span className="text-fg-3 shrink-0 text-xs tabular-nums">
            · {secondary}
          </span>
        ) : null}
      </span>
    </div>
  );
};

/** "Dana is typing…": another member writing in the composer. */
const HumanTypingRow = ({ typer }: { typer: Typer }) => (
  <div className="flex h-8 items-center gap-2.5">
    <ParticipantAvatar participant={typer.person} size={24} />
    <span className="text-sm font-semibold">{typer.person.name}</span>
    <span className="text-fg-2 flex min-w-0 items-center gap-1.5 text-sm">
      <LiveIndicator phase="writing" />
      <span>is typing…</span>
    </span>
  </div>
);

const agentItems = (agents: readonly AgentParticipant[]) => {
  const items: { key: string; value: LiveRow }[] = [];
  for (const agent of agents) {
    const live = liveOf(agent);
    if (live) {
      items.push({ key: agent.id, value: { agent, live } });
    }
  }
  return items;
};

/**
 * Bottom of the timeline: one compact row per member typing and per
 * orchestrator mid-turn, like a chat typing indicator. The slot is always one
 * row tall, so the first row appearing or clearing never moves the timeline
 * above it. An orchestrator row waits ROW_SHOW_AFTER_MS before appearing (so
 * a blip never renders), stays ROW_MIN_VISIBLE_MS, and fades out with its
 * last label; human typing rows appear at once.
 */
export const TypingRows = ({
  agents,
  typers = [],
}: {
  agents: readonly AgentParticipant[];
  /** Other members typing now (never the viewer). */
  typers?: readonly Typer[];
}) => {
  const liveItems = agentItems(agents);
  const agentRows = usePresenceTransition(
    liveItems,
    liveItems
      .map(({ key, value: { live } }) => `${key}|${labelKey(live)}|${live.at}`)
      .join(","),
    agentTiming
  );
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
      ...agentRows
        .filter((row) => row.state === "shown")
        .map((row) => sentence(row.value.agent, row.value.live)),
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
      {agentRows.map((row) => (
        <PresenceRow key={row.key} state={row.state}>
          <TypingRow agent={row.value.agent} live={row.value.live} />
        </PresenceRow>
      ))}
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

/** A transcript item as one live line: "Running `bun test`", "Thinking", "Writing". */
const describeItem = (row: TranscriptRow): string | undefined => {
  switch (row.type) {
    case "tool-call": {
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
