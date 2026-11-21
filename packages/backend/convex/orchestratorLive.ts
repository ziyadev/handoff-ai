import type { LivePhase } from "./threadModel";
import { clipLine, THREAD_STATUS_LABELS } from "./threadModel";

// Live progress of an orchestrator turn (`agentLive` rows, agentLive.ts): what the lead or
// a specialist is doing right now, for people watching the thread. Labels come
// from the tool name and a few safe arguments (handles, role slugs, a short
// link label), never from free text, and are at most LIVE_LABEL_MAX chars.
// Pure module; orchestratorAgent.ts writes it through threadOps.setLive.

export const LIVE_LABEL_MAX = 60;
/** Writes per agent are at least this far apart. */
export const LIVE_THROTTLE_MS = 1000;

export const LIVE_START_LABEL = "Reading the thread";
export const LIVE_THINKING_LABEL = "Thinking";

/**
 * Wake kinds someone expects an answer to (a person wrote, approved, a worker
 * asked, a new thread or a hand-off to act on): their turn shows as working
 * and "Reading the thread" from the start. Any other turn (status, CI, worker
 * finished/stopped...) often only waits, so it stays quiet until the model
 * makes its first visible move (a tool call other than `wait`).
 */
const REPLY_WAKE_KINDS: ReadonlySet<string> = new Set([
  "human-message",
  "approval",
  "worker-question",
  "thread-created",
  "handoff",
]);

/** Whether a turn on events of these kinds is shown from its start. */
export const turnShowsAtStart = (kinds: Iterable<string>): boolean => {
  for (const kind of kinds) {
    if (REPLY_WAKE_KINDS.has(kind)) {
      return true;
    }
  }
  return false;
};

/** Tools that don't make a quiet turn visible on their own. */
export const QUIET_TOOLS: ReadonlySet<string> = new Set(["wait"]);

const HANDLE_MAX = 40;
const LEADING_AT = /^@+/u;
const UNSAFE_HANDLE_CHARS = /[^\w.-]/gu;
const GITHUB_REF =
  /^https?:\/\/github\.com\/[^/]+\/(?<repo>[^/]+)\/(?:pull|issues)\/(?<n>\d+)/u;
const LINEAR_REF = /^https?:\/\/linear\.app\/[^/]+\/issue\/(?<key>[A-Z]+-\d+)/u;

export interface LiveLabel {
  label: string;
  phase: LivePhase;
}

const field = (input: unknown, key: string): string => {
  if (typeof input !== "object" || input === null) {
    return "";
  }
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
};

/** `@fixer` from "fixer" / "@fixer"; "a worker" when empty. */
const handle = (raw: string, fallback: string): string => {
  const clean = raw
    .trim()
    .replace(LEADING_AT, "")
    .replace(UNSAFE_HANDLE_CHARS, "")
    .slice(0, HANDLE_MAX);
  return clean ? `@${clean}` : fallback;
};

/** "feedbackr#20", "ENG-12", else the link's host. */
export const shortLinkLabel = (url: string): string => {
  const github = GITHUB_REF.exec(url)?.groups;
  if (github) {
    return `${github.repo}#${github.n}`;
  }
  const linear = LINEAR_REF.exec(url)?.groups?.key;
  if (linear) {
    return linear;
  }
  try {
    return new URL(url).hostname || "a link";
  } catch {
    return "a link";
  }
};

const statusLabel = (status: string): string =>
  status in THREAD_STATUS_LABELS
    ? THREAD_STATUS_LABELS[status as keyof typeof THREAD_STATUS_LABELS]
    : status;

/** The live line for a tool call about to run. */
export const liveLabelFor = (name: string, input: unknown): LiveLabel => {
  const tool = (label: string): LiveLabel => ({
    phase: "tool",
    label: clipLine(label, LIVE_LABEL_MAX),
  });
  switch (name) {
    case "post_message":
      return { phase: "writing", label: "Writing a message" };
    case "delegate":
      return tool(`Delegating to ${handle(field(input, "role"), "a worker")}`);
    case "message_worker":
      return tool(`Messaging ${handle(field(input, "agent"), "a worker")}`);
    case "stop_worker":
      return tool(`Stopping ${handle(field(input, "agent"), "a worker")}`);
    case "update_role":
      return tool(
        `Switching ${handle(field(input, "role"), "a worker")}'s model here`
      );
    case "note_decision":
      return tool("Noting a decision");
    case "handoff_search_tools":
      return tool("Looking up workspace tools");
    case "handoff_call":
      return tool(`Using ${field(input, "tool") || "a workspace tool"}`);
    case "open_pull_request":
      return tool("Opening a pull request");
    case "mark_pr_ready":
      return tool("Marking the pull request ready");
    case "request_approval":
      return tool("Asking for approval");
    case "set_status":
      return tool(
        `Moving the thread to ${statusLabel(field(input, "status"))}`
      );
    case "hand_off":
      return tool(
        `Handing off to ${handle(field(input, "orchestrator"), "a specialist")}`
      );
    case "recall_specialist":
      return tool(`Recalling ${handle(field(input, "agent"), "a specialist")}`);
    case "report":
      return { phase: "writing", label: "Writing the report" };
    case "link":
      return tool(`Linking ${shortLinkLabel(field(input, "url"))}`);
    case "thread_state":
      return tool("Checking the thread");
    case "wait":
      return tool("Wrapping up");
    default:
      return tool("Working");
  }
};

export interface LiveWrite {
  label: string;
  phase: LivePhase;
  step: number;
}

/**
 * Orders and throttles one agent's live writes: each report gets the next
 * `step`, writes are at least LIVE_THROTTLE_MS apart, and a report that is
 * still waiting for its slot is replaced by a newer one (only the latest
 * step is written), so the queue never lags behind the turn.
 */
export const createLiveReporter = (options: {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  write: (live: LiveWrite & { at: number }) => Promise<void>;
}) => {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let step = 0;
  let lastAt = Number.NEGATIVE_INFINITY;
  let pending: LiveWrite | null = null;
  let draining = false;
  let chain: Promise<void> = Promise.resolve();
  const drain = async () => {
    while (pending) {
      const wait = lastAt + LIVE_THROTTLE_MS - now();
      if (wait > 0) {
        // biome-ignore lint/performance/noAwaitInLoops: writes are throttled one at a time
        await sleep(wait);
      }
      const write: LiveWrite = pending;
      pending = null;
      lastAt = now();
      try {
        await options.write({ ...write, at: lastAt });
      } catch {
        // Best effort: progress never fails a turn.
      }
    }
    draining = false;
  };
  const report = (phase: LivePhase, label: string): Promise<void> => {
    step += 1;
    pending = { phase, label: clipLine(label, LIVE_LABEL_MAX), step };
    if (!draining) {
      draining = true;
      chain = drain();
    }
    return chain;
  };
  return {
    report,
    tool: (name: string, input: unknown) => {
      const { phase, label } = liveLabelFor(name, input);
      return report(phase, label);
    },
    /** Waits for queued writes (before clearing `live`). */
    settle: () => chain,
  };
};

/** No model step for this long: the live line says so. */
export const LIVE_IDLE_MS = 60_000;
export const LIVE_IDLE_LABEL = "Waiting on the model…";
/** Hard cap on one model call (a step: one request and its tool calls). */
export const MODEL_STEP_TIMEOUT_MS = 90_000;
/** Hard cap on one whole turn; the 4 min watchdog covers dead actions. */
export const TURN_BUDGET_MS = 3 * 60 * 1000;

export type TurnTimeout = "step" | "turn";

interface Timers {
  clear: (id: unknown) => void;
  set: (fn: () => void, ms: number) => unknown;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * A turn's clocks: aborts `signal` when one model step runs past
 * MODEL_STEP_TIMEOUT_MS or the turn past TURN_BUDGET_MS (`timedOut` says
 * which), and calls `onIdle` once no step happened for LIVE_IDLE_MS. Call
 * `step()` on every model step and tool call, `dispose()` at the end.
 */
export const createTurnClock = (options: {
  idleMs?: number;
  onIdle: () => void;
  stepMs?: number;
  timers?: Timers;
  turnMs?: number;
}) => {
  const timers = options.timers ?? realTimers;
  const controller = new AbortController();
  let timedOut: TurnTimeout | null = null;
  const abort = (reason: TurnTimeout) => {
    if (!timedOut) {
      timedOut = reason;
      controller.abort(new Error(`orchestrator ${reason} timeout`));
    }
  };
  const turnTimer = timers.set(
    () => abort("turn"),
    options.turnMs ?? TURN_BUDGET_MS
  );
  let stepTimer: unknown;
  let idleTimer: unknown;
  const step = () => {
    timers.clear(stepTimer);
    timers.clear(idleTimer);
    if (timedOut) {
      return;
    }
    stepTimer = timers.set(
      () => abort("step"),
      options.stepMs ?? MODEL_STEP_TIMEOUT_MS
    );
    idleTimer = timers.set(options.onIdle, options.idleMs ?? LIVE_IDLE_MS);
  };
  step();
  return {
    signal: controller.signal,
    step,
    timedOut: () => timedOut,
    dispose: () => {
      timers.clear(turnTimer);
      timers.clear(stepTimer);
      timers.clear(idleTimer);
    },
  };
};
