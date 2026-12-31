import { isGatewayMode } from "./llmGateway";
import type { LivePhase, TurnWork } from "./threadModel";
import {
  clipLine,
  messageLength,
  ORCHESTRATOR_MESSAGE_MAX,
  THREAD_STATUS_LABELS,
  URL_CHARS,
} from "./threadModel";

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
export const LIVE_WRITING_LABEL = "Writing a message";

/**
 * Wake kinds someone expects an answer to (a person wrote, approved, a worker
 * asked, a new thread or a hand-off to act on): their turn shows as working
 * and "Reading the thread" from the start. Any other turn (status, CI, worker
 * finished/stopped...) often only waits, so it stays quiet until the model
 * makes its first visible move (a tool call other than `wait`).
 */
/**
 * The event that goes on with a turn cut off by its own limits (steps or
 * time) in the middle of its work (orchestratorWake.ts endTurn).
 */
export const TURN_CONTINUE_KIND = "turn-continue";

const REPLY_WAKE_KINDS: ReadonlySet<string> = new Set([
  "human-message",
  // The same work going on: shown from the start, as the turn before was.
  TURN_CONTINUE_KIND,
  "approval",
  "worker-question",
  "thread-created",
  "handoff",
  // A message relayed from the Home chat into one of its tasks.
  "chat-message",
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
/** A thread key safe to show in a live label ("HND-12"). */
const THREAD_KEY_LABEL = /^HND-\d{1,9}$/u;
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

/**
 * The live line for one of the orchestrator's own tools, from its name and a
 * few safe arguments; undefined for any other tool (its definition's own
 * label is used then, orchestratorProgress.ts activityOf).
 */
export const knownLiveLabel = (
  name: string,
  input: unknown
): LiveLabel | undefined => {
  const tool = (label: string): LiveLabel => ({
    phase: "tool",
    label: clipLine(label, LIVE_LABEL_MAX),
  });
  switch (name) {
    case "post_message":
      return { phase: "writing", label: LIVE_WRITING_LABEL };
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
    case "update_todos":
      return tool("Updating the plan");
    case "search_threads":
      return tool("Searching past threads");
    case "read_thread": {
      const key = field(input, "thread").trim().toUpperCase();
      return tool(
        THREAD_KEY_LABEL.test(key) ? `Reading ${key}` : "Reading a past thread"
      );
    }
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
    case "request_human":
      return tool("Asking a person");
    case "set_status":
      return tool(
        `Moving the thread to ${statusLabel(field(input, "status"))}`
      );
    case "hand_off":
      return tool(
        `Handing off to ${handle(field(input, "orchestrator"), "a specialist")}`
      );
    case "handoff_to_agent":
      return tool(
        `Handing work to ${handle(field(input, "agent"), "a teammate")}`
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
      return;
  }
};

/** The live line for a tool call about to run. */
export const liveLabelFor = (name: string, input: unknown): LiveLabel =>
  knownLiveLabel(name, input) ?? {
    phase: "tool",
    label: clipLine("Working", LIVE_LABEL_MAX),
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
 * step is written), so the queue never lags behind the turn. Reports run in
 * the background: progress lines must never slow down the work they describe.
 */
export const createLiveReporter = (options: {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** The turn's steps, read at write time (the newest go with each write). */
  snapshot?: () => TurnWork;
  write: (live: LiveWrite & { at: number }, work?: TurnWork) => Promise<void>;
}) => {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let step = 0;
  let lastAt = Number.NEGATIVE_INFINITY;
  let pending: LiveWrite | null = null;
  let draining = false;
  let stopped = false;
  let chain: Promise<void> = Promise.resolve();
  let writing: Promise<void> = Promise.resolve();
  const writeOnce = async (live: LiveWrite) => {
    lastAt = now();
    try {
      await options.write({ ...live, at: lastAt }, options.snapshot?.());
    } catch {
      // Best effort: progress never fails a turn.
    }
  };
  const drain = async () => {
    while (pending) {
      const wait = lastAt + LIVE_THROTTLE_MS - now();
      if (wait > 0) {
        // biome-ignore lint/performance/noAwaitInLoops: writes are throttled one at a time
        await sleep(wait);
      }
      // `stop` may have dropped it during the sleep.
      const next: LiveWrite | null = pending;
      pending = null;
      if (next) {
        writing = writeOnce(next);
        await writing;
      }
    }
    draining = false;
  };
  const report = (phase: LivePhase, label: string): void => {
    if (stopped) {
      return;
    }
    step += 1;
    pending = { phase, label: clipLine(label, LIVE_LABEL_MAX), step };
    if (!draining) {
      draining = true;
      chain = drain();
    }
  };
  return {
    report,
    tool: (name: string, input: unknown): void => {
      const { phase, label } = liveLabelFor(name, input);
      report(phase, label);
    },
    /** Waits until every queued write is done. */
    settle: () => chain,
    /**
     * Drops what's queued, ignores later reports and waits only for a write
     * already on its way (before clearing the live row).
     */
    stop: async () => {
      stopped = true;
      pending = null;
      await writing;
    },
  };
};

/**
 * Runs async writes one after another, in call order. A failed write
 * rejects for its own caller only.
 */
export const createSerial = () => {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(write: () => Promise<T>): Promise<T> => {
    const next = last.then(write, write);
    last = next.catch(() => undefined);
    return next;
  };
};

/** No model step for this long: the live line says so. */
export const LIVE_IDLE_MS = 60_000;
export const LIVE_IDLE_LABEL = "Waiting on the model…";
/**
 * The model's liveness: a turn whose model request sends nothing (no token,
 * no thinking, no tool-call delta) for this long ends as `stalled`, however
 * long it ran before. A model that keeps streaming (long thinking) is never
 * cut off by it.
 */
export const MODEL_SILENCE_MS = 90_000;
/**
 * Hard cap on one whole turn. It stays under the watchdog
 * (threadModel STALE_TURN_MS, 6 min) so a live turn finishes before the
 * watchdog replaces it.
 */
export const TURN_BUDGET_MS = 3.5 * 60 * 1000;

/**
 * A turn with less than this left after a step ends there (and goes on in
 * a new turn when it was in the middle of its work): a step started later
 * could be cut off by TURN_BUDGET_MS mid-call, a failure people see as a
 * turn that "kept thinking" and started over.
 */
export const TURN_WRAP_UP_MS = 45_000;
/**
 * Turns in a row that may go on from one cut off mid-work
 * (TURN_CONTINUE_KIND). Past it the work pauses with a note and Try again
 * (`unfinished`), so no chain of turns runs on unseen.
 */
export const MAX_CONTINUED_TURNS = 6;
/**
 * Dead turns in a row (the watchdog replaced them: the action died or never
 * finished) before the queue gives up with a note and Try again
 * (`no_progress`) instead of starting it over again.
 */
export const MAX_DEAD_TURNS = 2;

/** `silent`: the model sent nothing for MODEL_SILENCE_MS; `turn`: TURN_BUDGET_MS. */
export type TurnTimeout = "silent" | "turn";

// ---- Waits ------------------------------------------------------------------------------

/** What a `wait` can wait on (orchestratorContext.registerWait checks it). */
export const WAIT_ON = [
  "worker",
  "ci",
  "person",
  "approval",
  "pr_review",
  "specialist",
  "handoff",
  "timer",
] as const;
export type WaitOn = (typeof WAIT_ON)[number];
/** Longest wait `minutes` (a day). */
export const WAIT_MINUTES_MAX = 1440;

// ---- Failed turns ----------------------------------------------------------------------

/**
 * Why a turn failed, by where the failure arose (orchestratorAgent.ts
 * classifies; orchestratorWake.ts retries or escalates):
 * - model errors: `rate_limit`, `server`, `network`, `timeout` (the provider
 *   said so), `unknown`, `auth`, `credits`, `usage_limit` (a limit that lifts
 *   in hours), `model_unavailable` (404), `refused` (the model declined),
 *   `rejected` (the provider refused the request itself, 400);
 * - the model answered with nothing: `empty_reply` (no text, no tool call),
 *   `output_limit` (its output cap ran out before it wrote anything);
 * - `model_timeout`: the turn clock aborted while a model request was in flight;
 * - `stalled`: the model stopped sending anything mid-turn (MODEL_SILENCE_MS);
 * - `backend`: a Convex call failed, or the clock aborted while a tool ran;
 * - `internal`: anything else; `no_action`: the model wrote a reply nobody
 *   could be given (a worker or CI event, no tool call);
 * - `not_configured`: no OPENROUTER_API_KEY (nor LLM_GATEWAY_URL).
 */
export type TurnFailureKind =
  | "auth"
  | "backend"
  | "credits"
  | "empty_reply"
  | "internal"
  | "model_timeout"
  | "model_unavailable"
  | "network"
  | "no_action"
  | "no_progress"
  | "not_configured"
  | "output_limit"
  | "rate_limit"
  | "refused"
  | "rejected"
  | "server"
  | "stalled"
  | "timeout"
  | "unfinished"
  | "unknown"
  | "usage_limit";

const PROVIDER_ERROR = "The model provider had an error";

/** The cause sentence for a failed turn (no trailing period). */
export const TURN_FAILURE_TEXT: Record<TurnFailureKind, string> = {
  auth: "The model provider rejected the API key (check OPENROUTER_API_KEY)",
  backend: "Handoff's backend was slow or unavailable",
  credits: "The model account is out of credits",
  empty_reply: "The model sent back an empty reply",
  internal: "The orchestrator hit an internal error",
  model_timeout: "The model did not answer in time",
  model_unavailable:
    "The orchestrator's model isn't available (pick another model for it)",
  network: PROVIDER_ERROR,
  no_action: "The orchestrator's turn ended without doing anything",
  no_progress:
    "The work stopped making progress (its turn never finished), so Handoff ended it",
  not_configured: "The orchestrator is not configured (OPENROUTER_API_KEY)",
  output_limit: "The model used up its output limit before it replied",
  rate_limit: "The model provider is rate-limiting",
  refused: "The model declined to answer this request",
  rejected: "The model provider rejected the request",
  server: PROVIDER_ERROR,
  stalled: `The model stopped responding (nothing for ${MODEL_SILENCE_MS / 1000} seconds), so the turn was ended`,
  timeout: PROVIDER_ERROR,
  unfinished: `The work needed more than ${MAX_CONTINUED_TURNS} rounds of steps in a row, so Handoff paused it`,
  unknown: PROVIDER_ERROR,
  usage_limit: "The model account reached its usage limit",
};

/** Failure kinds a retry can't fix: a person has to act. */
export const BLOCKED_FAILURES: ReadonlySet<string> = new Set([
  "auth",
  "credits",
  "model_unavailable",
  "not_configured",
  "output_limit",
  "refused",
  "rejected",
  // A stalled model: a person decides to try again (no silent backoff).
  "stalled",
  // Work that ran long or stopped finishing: a person decides to go on.
  "no_progress",
  "unfinished",
  "usage_limit",
]);

/**
 * The desktop app's texts (llmGateway.ts): the models run on the user's own
 * subscription, signed in under Settings, not on a deployment key.
 */
export const GATEWAY_FAILURE_TEXT: Partial<Record<TurnFailureKind, string>> = {
  auth: "The AI subscription's sign-in expired or was signed out (sign in again under Settings > AI accounts)",
  credits: "The AI subscription's usage limit is reached",
  model_unavailable:
    "The orchestrator's model isn't available on this AI subscription (pick another model for it)",
  not_configured:
    "No AI subscription is signed in (sign in under Settings > AI accounts)",
  rate_limit: "The AI subscription is rate-limiting",
  // A 400: the request itself, not the sign-in (that is a 401/403, "auth").
  rejected:
    "The AI model refused Handoff's request as invalid (not a sign-in problem)",
  usage_limit:
    "The AI subscription's usage limit is reached until it resets (reply here then)",
};

/** The cause sentence for a stored failure kind (unknown kinds: internal). */
export const turnFailureText = (
  kind: string,
  gateway: boolean = isGatewayMode()
): string => {
  if (!Object.hasOwn(TURN_FAILURE_TEXT, kind)) {
    return TURN_FAILURE_TEXT.internal;
  }
  const known = kind as TurnFailureKind;
  return (
    (gateway ? GATEWAY_FAILURE_TEXT[known] : undefined) ??
    TURN_FAILURE_TEXT[known]
  );
};

interface Timers {
  clear: (id: unknown) => void;
  set: (fn: () => void, ms: number) => unknown;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** The abort reason of a turn a person stopped. */
export const TURN_STOPPED_MESSAGE = "orchestrator turn stopped";
/** How often a running lead turn checks whether a person pressed Stop. */
export const STOP_POLL_MS = 400;

/**
 * Polls `check` every STOP_POLL_MS until it says stop (then `onStop` runs
 * once) or `dispose`. A failed check is ignored (the next one retries).
 */
export const watchForStop = (options: {
  check: () => Promise<boolean>;
  everyMs?: number;
  onStop: () => void;
  timers?: Timers;
}) => {
  const timers = options.timers ?? realTimers;
  const every = options.everyMs ?? STOP_POLL_MS;
  let done = false;
  let timer: unknown;
  const tick = async () => {
    if (done) {
      return;
    }
    let stop = false;
    try {
      stop = await options.check();
    } catch {
      stop = false;
    }
    if (done) {
      return;
    }
    if (stop) {
      done = true;
      options.onStop();
      return;
    }
    timer = timers.set(() => {
      tick().catch(() => undefined);
    }, every);
  };
  timer = timers.set(() => {
    tick().catch(() => undefined);
  }, every);
  return {
    dispose: () => {
      done = true;
      timers.clear(timer);
    },
  };
};

/**
 * A turn's clocks: aborts `signal` when nothing happened for
 * MODEL_SILENCE_MS (no step, tool call or streamed chunk) or the turn runs
 * past TURN_BUDGET_MS (`timedOut` says which), and calls `onIdle` once no
 * step happened for LIVE_IDLE_MS. Call `step()` on every model step and
 * tool call, `alive()` on every streamed chunk, `dispose()` at the end.
 */
export const createTurnClock = (options: {
  idleMs?: number;
  /** The wall clock (tests). */
  now?: () => number;
  onIdle: () => void;
  silenceMs?: number;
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
  let stopped = false;
  const now = options.now ?? Date.now;
  const turnMs = options.turnMs ?? TURN_BUDGET_MS;
  const endsAt = now() + turnMs;
  const turnTimer = timers.set(() => abort("turn"), turnMs);
  let silenceTimer: unknown;
  let idleTimer: unknown;
  const alive = () => {
    timers.clear(silenceTimer);
    if (timedOut || stopped) {
      return;
    }
    silenceTimer = timers.set(
      () => abort("silent"),
      options.silenceMs ?? MODEL_SILENCE_MS
    );
  };
  const step = () => {
    timers.clear(idleTimer);
    alive();
    if (timedOut || stopped) {
      return;
    }
    idleTimer = timers.set(options.onIdle, options.idleMs ?? LIVE_IDLE_MS);
  };
  step();
  return {
    signal: controller.signal,
    step,
    /** A streamed chunk arrived: the model is alive. */
    alive,
    /** How long the turn may still run (0 once its budget is spent). */
    timeLeft: () => Math.max(0, endsAt - now()),
    timedOut: () => timedOut,
    /** A person pressed Stop: aborts the model call (not a timeout). */
    stop: () => {
      if (timedOut || stopped) {
        return;
      }
      stopped = true;
      controller.abort(new Error(TURN_STOPPED_MESSAGE));
    },
    stopped: () => stopped,
    dispose: () => {
      timers.clear(turnTimer);
      timers.clear(silenceTimer);
      timers.clear(idleTimer);
    },
  };
};

// ---- Draft reply (streaming) -----------------------------------------------------------

/**
 * Draft writes per agent are at least this far apart (latest value wins):
 * about three a second reads as live typing and keeps a streaming reply from
 * queueing mutations on a busy backend.
 */
export const DRAFT_THROTTLE_MS = 300;
/** A draft longer than this is cut (the post itself allows far less). */
export const DRAFT_MAX = 1000;

const JSON_ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};
const HEX4 = /^[0-9a-fA-F]{4}$/u;

interface JsonString {
  /** Index just past the closing quote; absent when the string is cut off. */
  end?: number;
  value: string;
}

/** Decodes the JSON string starting at `json[start]` (a quote), as far as it goes. */
const readJsonString = (json: string, start: number): JsonString => {
  let value = "";
  let index = start + 1;
  while (index < json.length) {
    const char = json[index];
    if (char === '"') {
      return { value, end: index + 1 };
    }
    if (char !== "\\") {
      value += char;
      index += 1;
      continue;
    }
    const code = json[index + 1];
    if (code === undefined) {
      break;
    }
    if (code === "u") {
      const hex = json.slice(index + 2, index + 6);
      if (!HEX4.test(hex)) {
        break;
      }
      value += String.fromCharCode(Number.parseInt(hex, 16));
      index += 6;
      continue;
    }
    value += JSON_ESCAPES[code] ?? code;
    index += 2;
  }
  return { value };
};

const WHITESPACE = /\s/u;

const skipWhitespace = (json: string, start: number): number => {
  let index = start;
  while (index < json.length && WHITESPACE.test(json[index] ?? "")) {
    index += 1;
  }
  return index;
};

interface KeyMatch {
  /** Where scanning goes on. */
  next: number;
  /** The key's (possibly partial) string value, when it is the key looked for. */
  value?: string;
}

/** After a top-level key ending at `end`: its string value if it is `key`. */
const matchKey = (
  json: string,
  end: number,
  name: string,
  key: string
): KeyMatch => {
  const colon = skipWhitespace(json, end);
  if (json[colon] !== ":") {
    return { next: end };
  }
  const valueAt = skipWhitespace(json, colon + 1);
  if (name === key && json[valueAt] === '"') {
    return { next: valueAt, value: readJsonString(json, valueAt).value };
  }
  return { next: colon + 1 };
};

const OPENERS = new Set(["{", "["]);
const CLOSERS = new Set(["}", "]"]);

interface ScanState {
  depth: number;
  /** At depth 1, the next string is a key. */
  expectKey: boolean;
}

/** Nesting after one character outside strings. */
const structural = (
  char: string,
  depth: number,
  expectKey: boolean
): ScanState => {
  if (OPENERS.has(char)) {
    return { depth: depth + 1, expectKey: char === "{" && depth === 0 };
  }
  if (CLOSERS.has(char)) {
    return { depth: depth - 1, expectKey };
  }
  if (char === "," && depth === 1) {
    return { depth, expectKey: true };
  }
  return { depth, expectKey };
};

/**
 * The (possibly partial) string value of top-level key `key` in streamed,
 * possibly incomplete JSON object text: `{"text":"Hel` → "Hel". Undefined
 * until that value has started. Escapes are decoded; a cut-off escape is
 * left out until the rest arrives.
 */
export const partialJsonStringField = (
  json: string,
  key: string
): string | undefined => {
  let depth = 0;
  let expectKey = false;
  let index = 0;
  while (index < json.length) {
    const char = json[index] ?? "";
    if (char === '"') {
      const token = readJsonString(json, index);
      if (token.end === undefined) {
        return;
      }
      index = token.end;
      if (depth === 1 && expectKey) {
        expectKey = false;
        const match = matchKey(json, index, token.value, key);
        if (match.value !== undefined) {
          return match.value;
        }
        index = match.next;
      }
      continue;
    }
    ({ depth, expectKey } = structural(char, depth, expectKey));
    index += 1;
  }
};

const HIGH_SURROGATE_MIN = 0xd8_00;
const HIGH_SURROGATE_MAX = 0xdb_ff;

/**
 * `text` cut to `max` UTF-16 units without a lone high surrogate at the end
 * (an emoji cut in half by the limit or by a `\uD83D` escape whose pair
 * hasn't streamed in yet), which isn't valid text to store.
 */
const clipDraft = (text: string, max: number): string => {
  const clipped = text.slice(0, max);
  const last = clipped.charCodeAt(clipped.length - 1);
  return last >= HIGH_SURROGATE_MIN && last <= HIGH_SURROGATE_MAX
    ? clipped.slice(0, -1)
    : clipped;
};

/**
 * Throttles one agent's draft writes: at most one write per
 * DRAFT_THROTTLE_MS, only the latest value is written, unchanged values are
 * skipped, and `flush` waits for the last one. `seal` stops writing (the
 * message is about to post and clears the draft itself) until `open`.
 */
export const createDraftReporter = (options: {
  /** Longest draft written (default DRAFT_MAX; a Home chat's is longer). */
  max?: number | undefined;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  write: (draft: string) => Promise<void>;
}) => {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let pending: string | null = null;
  // What the row holds as far as we know; null = unknown (after a seal).
  let written: string | null = "";
  let sealed = false;
  // The last draft set (shown or about to be): a stopped turn keeps it.
  let latest = "";
  let lastAt = Number.NEGATIVE_INFINITY;
  let draining = false;
  let chain: Promise<void> = Promise.resolve();
  const drain = async () => {
    while (pending !== null) {
      const wait = lastAt + DRAFT_THROTTLE_MS - now();
      if (wait > 0) {
        // biome-ignore lint/performance/noAwaitInLoops: writes are throttled one at a time
        await sleep(wait);
      }
      const next: string | null = pending;
      pending = null;
      if (next === null || next === written) {
        continue;
      }
      lastAt = now();
      try {
        await options.write(next);
        written = next;
      } catch {
        // Best effort: a draft never fails a turn.
        written = null;
      }
    }
    draining = false;
  };
  return {
    /** The latest draft ("" clears it); ignored while sealed. */
    set: (draft: string) => {
      if (sealed) {
        return;
      }
      pending = clipDraft(draft, options.max ?? DRAFT_MAX);
      latest = pending;
      if (!draining) {
        draining = true;
        chain = drain();
      }
    },
    /** Waits until the latest draft is written. */
    flush: () => chain,
    /** Drops what's queued and stops writing until `open`. */
    seal: async () => {
      sealed = true;
      pending = null;
      await chain;
      written = null;
    },
    open: () => {
      sealed = false;
    },
    isSealed: () => sealed,
    /** The last draft set ("" when none, or cleared). */
    latest: () => latest,
  };
};

/** The few fields of a stream chunk (ai's TextStreamPart) a draft reads. */
export interface DraftChunk {
  delta?: string;
  id?: string;
  text?: string;
  toolName?: string;
  type: string;
}

const ELLIPSIS = "\u2026";
const URL_IN_TEXT = /https?:\/\/\S+/gu;
/** A URL still streaming in at the end: "h", "htt", "https:/"... */
const PARTIAL_URL_END = /(?<=^|\s)h(?:t(?:t(?:ps?(?::\/{0,2})?)?)?)?$/u;

/**
 * Where to cut `text` so its start counts at most `room` toward the message
 * cap (each URL as URL_CHARS, like messageLength); a URL is never cut in half.
 */
const cutAtCount = (text: string, room: number): number => {
  let counted = 0;
  let index = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const plain = match.index - index;
    if (counted + plain > room) {
      return index + room - counted;
    }
    counted += plain;
    if (counted + URL_CHARS > room) {
      return match.index;
    }
    counted += URL_CHARS;
    index = match.index + match[0].length;
  }
  const end = Math.min(text.length, index + room - counted);
  // Not inside a URL that hasn't fully arrived either.
  const partial = PARTIAL_URL_END.exec(text.slice(index));
  const partialAt = partial ? index + partial.index : text.length;
  return end > partialAt && end < text.length ? partialAt : end;
};

/**
 * The longest start of `text` that still fits the message cap with an
 * ellipsis after it. Drafts only grow at the end, so the cut stays put while
 * the rest streams in.
 */
const frozenAtLimit = (text: string, limit: number): string => {
  const room = limit - ELLIPSIS.length;
  return clipDraft(text, cutAtCount(text, room)).trimEnd();
};

/**
 * A draft as people may see it, with light checks only (partial text is
 * often not a valid message yet): trimmed, "" when blank, and past the
 * message cap frozen at the cap with a trailing ellipsis, so it never blinks
 * out mid-stream.
 */
export const shownDraft = (
  draft: string,
  limit: number = ORCHESTRATOR_MESSAGE_MAX
): string => {
  const trimmed = draft.trim();
  if (!trimmed || messageLength(trimmed) <= limit) {
    return trimmed;
  }
  return `${frozenAtLimit(trimmed, limit)}${ELLIPSIS}`;
};

/**
 * Turns a model stream's chunks into the turn's draft reply: the partial
 * `text` of a `post_message` call (tool-input-start / tool-input-delta), or
 * else plain text (text-delta) for the trailing-text path. A draft stays up
 * across steps until new text replaces it, so a refused post_message keeps
 * its bubble and the retry shows as a rewrite; once a post_message body was
 * shown this turn, plain text never replaces it. Posting the message (or
 * the turn ending) clears it. `canShow` false (the turn already posted or
 * reported) keeps it empty; `onWriting` runs when a post_message call starts
 * streaming.
 */
export const createDraftCapture = (options: {
  canShow: () => boolean;
  /** The message cap (a Home chat's is longer); default a task's. */
  limit?: number;
  onWriting: () => void;
  reporter: ReturnType<typeof createDraftReporter>;
}) => {
  const { reporter } = options;
  const limit = options.limit ?? ORCHESTRATOR_MESSAGE_MAX;
  const inputs = new Map<string, string>();
  let text = "";
  let postShown = false;
  // A draft past the cap, kept as first cut so it never shrinks (one per
  // source: "text" or a post_message call id).
  let frozen: { draft: string; source: string } | undefined;
  /** Shows `draft`; a blank one keeps what is up until real text arrives. */
  const show = (draft: string, source: string) => {
    if (!options.canShow()) {
      reporter.set("");
      return;
    }
    if (frozen?.source === source) {
      return;
    }
    const shown = shownDraft(draft, limit);
    if (!shown) {
      return;
    }
    if (messageLength(draft.trim()) > limit) {
      frozen = { draft: shown, source };
    }
    reporter.set(shown);
  };
  const startStep = () => {
    inputs.clear();
    text = "";
    frozen = undefined;
    if (!options.canShow()) {
      reporter.set("");
      return;
    }
    reporter.open();
    // Narration from the last step ("I'll send this to the fixer") goes; a
    // refused post_message body stays until its retry replaces it.
    if (!postShown) {
      reporter.set("");
    }
  };
  const addText = (delta: string | undefined) => {
    // Plain text never replaces a post_message body (this step's or a
    // refused one's from an earlier step).
    if (inputs.size === 0 && !postShown && delta) {
      text += delta;
      show(text, "text");
    }
  };
  const startInput = (id: string | undefined, toolName: string | undefined) => {
    if (toolName === "post_message" && id) {
      inputs.set(id, "");
      options.onWriting();
    }
  };
  const addInput = (id: string | undefined, delta: string | undefined) => {
    const json = id === undefined ? undefined : inputs.get(id);
    if (id === undefined || json === undefined) {
      return;
    }
    const next = `${json}${delta ?? ""}`;
    inputs.set(id, next);
    const body = partialJsonStringField(next, "text");
    if (body?.trim()) {
      postShown = true;
      show(body, id);
    }
  };
  return (chunk: DraftChunk) => {
    switch (chunk.type) {
      case "start-step":
        startStep();
        return;
      case "text-delta":
        addText(chunk.text);
        return;
      case "tool-input-start":
        startInput(chunk.id, chunk.toolName);
        return;
      case "tool-input-delta":
        addInput(chunk.id, chunk.delta);
        return;
      default:
        return;
    }
  };
};
