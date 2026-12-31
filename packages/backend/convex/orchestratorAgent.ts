import { Agent, createThread } from "@convex-dev/agent";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { ModelMessage, StepResult, ToolSet } from "ai";
import { generateText, isStepCount, wrapLanguageModel } from "ai";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { buildFileTools } from "./agentFileTools";
import { buildArtifactTools } from "./artifactTools";
import { withAttachments } from "./attachments";
import type { ContextBreakdown, ModelRequest } from "./contextBreakdown";
import {
  contextBreakdown,
  measureRequest,
  requestCaptureMiddleware,
} from "./contextBreakdown";
import { DEFAULT_CONTEXT_WINDOW, historyBudget } from "./contextCompaction";
import { isDesktop } from "./harnessFallback";
import type { MemoryDeps } from "./historyMemory";
import {
  COMPACTED_LABEL,
  COMPACTING_LABEL,
  COMPACTION_FAILED_LABEL,
  compactionTimeoutMs,
  replayHistory,
} from "./historyMemory";
import { convexMemoryDeps } from "./historyMemoryStore";
import type { ModelEndpoint } from "./llmGateway";
import { isGatewayMode, modelEndpoint } from "./llmGateway";
import { buildLocalFileTools } from "./localFileTools";
import { mentionsActivityOf } from "./mentionModel";
import { buildBrowserTools } from "./orchestratorBrowser";
import { CHAT_MESSAGE_MAX, checkChatMessage } from "./orchestratorChat";
import { buildChatSwitchTools } from "./orchestratorChatSwitch";
import { buildCiTools } from "./orchestratorCiTools";
import type { TurnSetup } from "./orchestratorContext";
import { buildFolderTools } from "./orchestratorFolders";
import { buildGitTools } from "./orchestratorGitTools";
import type { HandoffAccess } from "./orchestratorHandoff";
import type { HistoryStats } from "./orchestratorHistory";
import {
  cacheableInstructions,
  clipTurnMessages,
  createHistoryContextHandler,
  formatTurnUsage,
  guardToolInputs,
  openRouterModelSettings,
  orchestratorTemperature,
  refuseInvalidToolCallWith,
  turnUsage,
  withoutTurnEnd,
} from "./orchestratorHistory";
import { buildInspectTools } from "./orchestratorInspectTools";
import type { TurnFailureKind, TurnTimeout } from "./orchestratorLive";
import {
  BLOCKED_FAILURES,
  createDraftCapture,
  createDraftReporter,
  createLiveReporter,
  createSerial,
  createTurnClock,
  knownLiveLabel,
  LIVE_IDLE_LABEL,
  LIVE_START_LABEL,
  LIVE_THINKING_LABEL,
  QUIET_TOOLS,
  TURN_WRAP_UP_MS,
  turnShowsAtStart,
  watchForStop,
} from "./orchestratorLive";
import type { McpBridgeOptions, TurnTools } from "./orchestratorMcp";
import { buildMcpTools } from "./orchestratorMcp";
import type { MergeToolKinds } from "./orchestratorMerge";
import { buildMergeTools } from "./orchestratorMerge";
import { toModelSlug, toolChoiceFor } from "./orchestratorModels";
import {
  modelContextWindow,
  orchestratorMaxOutputTokens,
} from "./orchestratorOutputCap";
import {
  lastRequester,
  PARKED_IDLE_NUDGE,
  parkedHandoff,
  parkedRules,
  parkedToolset,
  postParkedReply,
} from "./orchestratorParked";
import { textInsteadOfToolCall } from "./orchestratorPlainText";
import { buildPlanningTools } from "./orchestratorPlanning";
import type { ProgressChunk, ToolActivity } from "./orchestratorProgress";
import { activityOf, createTurnProgress } from "./orchestratorProgress";
import type { TurnEvent } from "./orchestratorPrompt";
import {
  buildInstructions,
  buildTurnState,
  expandEventText,
  formatEvents,
  turnStateMessage,
} from "./orchestratorPrompt";
import { buildReviewTools } from "./orchestratorReviewTools";
import { loadSetup } from "./orchestratorSetup";
import { buildTaskTools } from "./orchestratorTasks";
import type { ToolScope } from "./orchestratorTools";
import {
  actedToolsOf,
  buildOrchestratorTools,
  guardRefusals,
  newTurnState,
  postAuthorOf,
} from "./orchestratorTools";
import { WAKE_TEXT_MAX } from "./orchestratorWake";
import { buildRoutineAgentTools } from "./routineAgentTools";
import { buildRoutineFileTools } from "./routineFiles";
import type {
  LivePhase,
  ReasoningEffort,
  TurnWork,
  WakePayload,
} from "./threadModel";
import {
  checkOrchestratorMessage,
  clampSummary,
  clipLine,
  messageLength,
  ORCHESTRATOR_MESSAGE_MAX,
  REPORT_SUMMARY_MAX,
} from "./threadModel";
import { permissionGate } from "./threadPermissions";
import type { ToolCallCutOffs } from "./toolCallCutOff";
import {
  createToolCallCutOffs,
  MAX_CUT_OFF_CALLS,
  toolCallCutOffMiddleware,
} from "./toolCallCutOff";
import { recordTurnUsage } from "./usageTurn";

// One orchestrator turn (docs/threads-runtime-design.md, "Runtime choice"):
// load the thread's context, add the pending events as a user message to the
// thread's @convex-dev/agent thread, run the lead's OpenRouter model with the
// tools until it calls `wait` (or, for a specialist, `report`) or hits the
// step cap, and record the cost. Each orchestrator agent of a thread (the lead
// and every specialist it handed work to) runs its own turns.
// `orchestratorRuntime.turn` calls `runOrchestratorTurn` and always finishes
// the turn afterwards with its result: done, retry (the model provider or
// the backend failed, or the turn did nothing) or blocked (a person must
// act: no key, no credits); orchestratorWake.ts retries or escalates.

/** Step cap per turn (each step = one model call + its tool calls). */
export const MAX_STEPS = 12;
const APP_URL = "https://handoff.dev";
const APP_NAME = "Handoff";
const LOG_TEXT_MAX = 500;

/** How a turn went (orchestratorRuntime.turnEndFor maps it to finishTurn). */
export interface TurnResult {
  /** It called a tool that may have changed something (actedTools). */
  acted: boolean;
  /** The side-effecting tools it called (orchestratorTools.hasSideEffect). */
  actedTools: string[];
  /**
   * Done, but cut off by its own limits (steps or time) in the middle of
   * its work: the next turn goes on at once (orchestratorWake.ts endTurn).
   */
  continued?: boolean;
  /** Why it failed (orchestratorLive TurnFailureKind). */
  errorKind?: string;
  outcome: "blocked" | "done" | "retry";
}

const DONE: TurnResult = { outcome: "done", acted: false, actedTools: [] };

/** A failed turn's result: blocked when a retry can't help. */
const failedResult = (
  kind: TurnFailureKind,
  turn: ToolScope["turn"] | null
): TurnResult => {
  const actedTools = turn ? actedToolsOf(turn) : [];
  return {
    outcome: BLOCKED_FAILURES.has(kind) ? "blocked" : "retry",
    errorKind: kind,
    acted: actedTools.length > 0,
    actedTools,
  };
};

/** The one re-prompt a turn gets when it ended without any tool call. */
export const IDLE_TURN_NUDGE =
  "System: your turn ended without any tool call, so nothing happened. Act now with your tools: delegate, message a worker, request approval, post one short message if a person needs an answer, then call wait (a specialist ends with report or wait).";

const BLOCKED_FALLBACK =
  "I stopped without finishing and couldn't take any action; the lead should check the brief.";

/** The reserved second-to-last step: say what's blocked, ask, or end. */
const SAY_TOOLS = ["post_message", "request_human", "request_approval"];
/** Tools that speak or end a turn: a step of only these isn't mid-work. */
const SAY_OR_END_TOOLS: ReadonlySet<string> = new Set([
  ...SAY_TOOLS,
  "wait",
  "report",
]);

/** Whether a finished step called a tool that does work (not say or wait). */
export const stepDidWork = (
  step: { toolCalls: readonly { toolName: string }[] } | undefined
): boolean =>
  (step?.toolCalls ?? []).some((call) => !SAY_OR_END_TOOLS.has(call.toolName));

/**
 * The turn reached its forced last steps (finalStepOverride): out of steps.
 * Was it in the middle of its work (its last free step did work)?
 */
export const noteStepCap = (
  turn: ToolScope["turn"],
  final: unknown,
  lastStep: Parameters<typeof stepDidWork>[0]
): void => {
  if (final) {
    turn.cutWhileWorking ??= stepDidWork(lastStep);
  }
};

/** A done turn cut off by its own limits mid-work goes on in the next one. */
export const goesOnIfCut = (
  result: TurnResult,
  turn: ToolScope["turn"]
): TurnResult =>
  result.outcome === "done" && turn.cutWhileWorking
    ? { ...result, continued: true }
    : result;

/** The turn log's note for a turn cut off mid-work. */
const cutNote = (turn: ToolScope["turn"]): string =>
  turn.cutWhileWorking ? ", cut off mid-work: goes on" : "";

/**
 * Whether the turn ends here because its time is nearly spent
 * (TURN_WRAP_UP_MS): a step started now could be cut off mid-call. Marks
 * the turn cut off mid-work when its last step did work, so the next turn
 * goes on (TurnResult.continued).
 */
export const outOfTurnTime = (
  timeLeftMs: number,
  turn: ToolScope["turn"],
  lastStep: Parameters<typeof stepDidWork>[0]
): boolean => {
  if (timeLeftMs >= TURN_WRAP_UP_MS) {
    return false;
  }
  turn.cutWhileWorking ??= stepDidWork(lastStep);
  return true;
};

/**
 * The last two steps a turn may take (0-based `stepNumber`). The second to
 * last, when the turn hasn't posted or waited, may only speak or end
 * (post_message, request_human, request_approval, report, wait): refused
 * calls can't eat the turn and leave it silent. The last can only end it:
 * `wait` for the lead, `report` or `wait` for a specialist (any wait is
 * accepted there). Undefined = no override.
 */
export const finalStepOverride = (
  stepNumber: number,
  turn: ToolScope["turn"],
  isSpecialist: boolean
): { activeTools: string[]; toolChoice: "required" } | undefined => {
  if (turn.waited) {
    return;
  }
  if (stepNumber >= MAX_STEPS - 1) {
    return {
      activeTools: isSpecialist ? ["report", "wait"] : ["wait"],
      toolChoice: "required",
    };
  }
  if (stepNumber === MAX_STEPS - 2 && turn.posted === 0) {
    return {
      activeTools: isSpecialist
        ? [...SAY_TOOLS, "report", "wait"]
        : [...SAY_TOOLS, "wait"],
      toolChoice: "required",
    };
  }
};

/** A turn that called no tool at all (no wait/report either). */
export const isIdleTurn = (turn: ToolScope["turn"]): boolean =>
  !turn.waited && turn.toolCalls.length === 0;

/**
 * A specialist's turn that did nothing even after the nudge: report
 * `blocked` with what it said, so the lead isn't left waiting.
 */
export const reportStalled = async (
  ctx: ActionCtx,
  scope: ToolScope,
  text: string
) => {
  if (!scope.agentKey) {
    return;
  }
  const summary =
    clampSummary(text.trim(), REPORT_SUMMARY_MAX) || BLOCKED_FALLBACK;
  scope.turn.reportId = await ctx.runMutation(internal.threadOps.postReport, {
    threadId: scope.threadId,
    agentKey: scope.agentKey,
    verdict: "blocked",
    summary,
    findings: [],
  });
  scope.turn.waited = true;
  scope.turn.waitReason = "reported blocked (stalled)";
};

// ---- Model errors ------------------------------------------------------------------

export type ModelErrorKind =
  | "auth"
  | "credits"
  | "model_unavailable"
  | "network"
  | "rate_limit"
  | "refused"
  | "rejected"
  | "server"
  | "timeout"
  | "unknown"
  | "usage_limit";

/** One short sentence per kind for the thread (raw detail stays in the logs). */
export const MODEL_ERROR_TEXT: Record<ModelErrorKind, string> = {
  auth: "Orchestrator couldn't reach its model: the API key was rejected. Check OPENROUTER_API_KEY",
  credits:
    "Orchestrator couldn't reach its model: the model account is out of credits",
  model_unavailable: "Orchestrator's model isn't available: pick another one",
  rate_limit: "Orchestrator's model is rate-limited right now",
  refused: "Orchestrator's model declined to answer this",
  rejected: "Orchestrator's model provider rejected the request",
  usage_limit: "Orchestrator's model account reached its usage limit",
  server: "Orchestrator's model provider had an error this turn",
  timeout: "Orchestrator's model timed out this turn",
  network: "Orchestrator lost its connection to the model this turn",
  unknown: "Orchestrator couldn't reach its model this turn",
};

const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_PAYMENT_REQUIRED = 402;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TIMEOUT = 408;
const HTTP_TOO_MANY = 429;
/** The local gateway's status for a model's refusal (llm-gateway.ts). */
const HTTP_REFUSED = 451;
const HTTP_SERVER_ERROR = 500;
const HTTP_GATEWAY_TIMEOUT = 504;
const ERROR_CHAIN_MAX = 4;

const AUTH_TEXT = /unauthori[sz]ed|invalid api key|api key|authentication/iu;
const CREDITS_TEXT = /credits|insufficient|payment required/iu;
const RATE_TEXT = /rate.?limit|too many requests|\b429\b/iu;
const TIMEOUT_TEXT = /timed? ?out|timeout|etimedout|deadline/iu;
const NETWORK_TEXT =
  /http2|econnreset|econnrefused|enotfound|socket|fetch failed|network|stream (?:was )?(?:closed|reset|error)|premature close|terminated/iu;
const SERVER_TEXT =
  /\b5\d\d\b|overloaded|internal server error|bad gateway|service unavailable/iu;

/** Each error of an AI SDK error chain (APICallError, RetryError), outermost first. */
const errorChain = (error: unknown): object[] => {
  const chain: object[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < ERROR_CHAIN_MAX && current; depth += 1) {
    if (typeof current !== "object") {
      break;
    }
    chain.push(current);
    current =
      Reflect.get(current, "lastError") ?? Reflect.get(current, "cause");
  }
  return chain;
};

/** The HTTP status anywhere in an AI SDK error chain (APICallError, RetryError). */
const statusOf = (error: unknown): number | undefined => {
  for (const link of errorChain(error)) {
    const status: unknown = Reflect.get(link, "statusCode");
    if (typeof status === "number") {
      return status;
    }
  }
};

/**
 * A rate limit that lifts later than this is a usage limit (a subscription's
 * 5-hour or weekly window): retrying every few minutes can't help.
 */
const USAGE_LIMIT_MIN_SECONDS = 15 * 60;

/** The provider's `retry-after` (seconds) anywhere in the chain. */
const retryAfterOf = (error: unknown): number | undefined => {
  for (const link of errorChain(error)) {
    const headers: unknown = Reflect.get(link, "responseHeaders");
    if (headers && typeof headers === "object") {
      const seconds = Number(Reflect.get(headers, "retry-after"));
      if (Number.isFinite(seconds) && seconds > 0) {
        return seconds;
      }
    }
  }
};

const STATUS_KINDS: ReadonlyMap<number, ModelErrorKind> = new Map([
  [HTTP_BAD_REQUEST, "rejected"],
  [HTTP_UNAUTHORIZED, "auth"],
  [HTTP_PAYMENT_REQUIRED, "credits"],
  [HTTP_FORBIDDEN, "auth"],
  [HTTP_NOT_FOUND, "model_unavailable"],
  [HTTP_TIMEOUT, "timeout"],
  [HTTP_TOO_MANY, "rate_limit"],
  [HTTP_REFUSED, "refused"],
  [HTTP_GATEWAY_TIMEOUT, "timeout"],
]);

const kindOfStatus = (
  status: number,
  error: unknown
): ModelErrorKind | undefined => {
  const kind = STATUS_KINDS.get(status);
  if (kind === "rate_limit") {
    const after = retryAfterOf(error);
    return after !== undefined && after >= USAGE_LIMIT_MIN_SECONDS
      ? "usage_limit"
      : "rate_limit";
  }
  if (kind) {
    return kind;
  }
  if (status >= HTTP_SERVER_ERROR) {
    return "server";
  }
};

const TEXT_KINDS: readonly [RegExp, ModelErrorKind][] = [
  [RATE_TEXT, "rate_limit"],
  [CREDITS_TEXT, "credits"],
  [AUTH_TEXT, "auth"],
  [TIMEOUT_TEXT, "timeout"],
  [NETWORK_TEXT, "network"],
  [SERVER_TEXT, "server"],
];

/** What kind of failure a model call hit (status first, then the message). */
export const classifyModelError = (error: unknown): ModelErrorKind => {
  const status = statusOf(error);
  const byStatus =
    status === undefined ? undefined : kindOfStatus(status, error);
  if (byStatus) {
    return byStatus;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Error && error.name === "AbortError") {
    return "timeout";
  }
  return (
    TEXT_KINDS.find(([pattern]) => pattern.test(message))?.[1] ?? "unknown"
  );
};

/** The auth note in the desktop app (models run on the user's subscription). */
export const GATEWAY_AUTH_TEXT =
  "Orchestrator couldn't reach its model: no AI subscription is signed in, or its sign-in expired. Sign in under Settings > AI accounts";

/** The thread note for a failed model call. */
export const modelErrorText = (error: unknown): string => {
  const kind = classifyModelError(error);
  return kind === "auth" && isGatewayMode()
    ? GATEWAY_AUTH_TEXT
    : MODEL_ERROR_TEXT[kind];
};

const AI_SDK_ERROR_NAME = /^AI_/u;
const CONVEX_CALL_ERROR =
  /\[Request ID: |Server Error|Uncaught (?:Convex)?Error|ConvexError|Too many (?:reads|bytes|documents)|Function execution timed out|transient error/iu;

/** An error the model call raised (an AI SDK error, or an HTTP status). */
const isModelError = (error: unknown): boolean =>
  statusOf(error) !== undefined ||
  (error instanceof Error && AI_SDK_ERROR_NAME.test(error.name));

/** An error a Convex call (runQuery / runMutation / runAction) threw. */
const isConvexCallError = (error: unknown): boolean => {
  if (error instanceof Error && error.name === "ConvexError") {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return CONVEX_CALL_ERROR.test(message);
};

/** Why a turn failed outside the model loop (setup, finishing). */
export const causeOfThrown = (error: unknown): TurnFailureKind =>
  isConvexCallError(error) ? "backend" : "internal";

/**
 * Why the model loop failed, by where: the turn clock aborting while a tool
 * ran is the backend's slowness, while the model was asked the model's; an
 * error from the model call is classified (classifyModelError); one a
 * Convex call threw is the backend's; anything else is internal.
 */
export const turnFailureKind = (
  error: unknown,
  where: { fromModel: boolean; inTool: boolean; timedOut: TurnTimeout | null }
): TurnFailureKind => {
  if (where.timedOut) {
    if (where.inTool) {
      return "backend";
    }
    return where.timedOut === "silent" ? "stalled" : "model_timeout";
  }
  if (where.fromModel || isModelError(error)) {
    return classifyModelError(error);
  }
  return causeOfThrown(error);
};

/**
 * The turn's model: OpenRouter, or in the desktop app the local LLM gateway
 * (llmGateway.ts), which speaks the same OpenAI-compatible protocol (incl.
 * `usage.cost`) and ignores the OpenRouter-only settings.
 */
const openRouterModel = (
  endpoint: ModelEndpoint,
  slug: string,
  effort: ReasoningEffort | undefined
) =>
  createOpenRouter({
    apiKey: endpoint.apiKey,
    baseURL: endpoint.baseURL,
    compatibility: "strict",
    appName: APP_NAME,
    appUrl: APP_URL,
    headers: { "X-Title": APP_NAME },
  }).chat(slug, {
    usage: { include: true },
    // Reasoning effort / prompt caching per model (orchestratorHistory.ts).
    ...openRouterModelSettings(slug, effort),
    // Only route to providers that support every parameter we send (tools).
    provider: { require_parameters: true },
  });

const languageModel = (
  endpoint: ModelEndpoint,
  slug: string,
  effort: ReasoningEffort | undefined,
  cutOffs: ToolCallCutOffs,
  onRequest: (request: ModelRequest) => void
) =>
  wrapLanguageModel({
    model: openRouterModel(endpoint, slug, effort),
    middleware: [
      // A tool call cut off by the output cap becomes a tool error.
      toolCallCutOffMiddleware(cutOffs),
      // Each request as sent, for the context card (contextBreakdown.ts).
      requestCaptureMiddleware(onRequest),
    ],
  });

/** OpenRouter's billed cost for the steps (usage accounting), in USD. */
export const stepsCostUsd = (
  steps: readonly Pick<StepResult<ToolSet>, "providerMetadata">[]
): number => {
  let total = 0;
  for (const step of steps) {
    const usage = step.providerMetadata?.openrouter?.usage;
    if (usage && typeof usage === "object" && !Array.isArray(usage)) {
      const { cost } = usage as Record<string, unknown>;
      if (typeof cost === "number" && Number.isFinite(cost)) {
        total += cost;
      }
    }
  }
  return total;
};

/** The turn's history from its memory, noted in the turn's stats. */
const replayInto = (memory: MemoryDeps, history: HistoryStats) => async () => {
  const replayed = await replayHistory(memory);
  history.compacted ||= replayed.compacted;
  history.fellBack ||= replayed.fellBack;
  history.tokensSent = replayed.tokensSent;
  return replayed;
};

/** How the summary step ends: done, or failed (the clipped history went). */
const compactionStepEnd = (ok: boolean) =>
  ok
    ? { label: COMPACTED_LABEL }
    : { label: COMPACTION_FAILED_LABEL, failed: true };

/** The history part of the turn log line. */
const historyNote = (history: HistoryStats): string => {
  const notes = [
    `trimmed ${history.trimmedChars}`,
    ...(history.compacted ? ["summarized"] : []),
    ...(history.fellBack ? ["summary failed: clipped"] : []),
  ];
  return `history ${history.historyMessages} msgs / ${history.historyChars} chars / ~${history.tokensSent ?? 0} tokens (${notes.join(", ")})`;
};

const ensureAgentThread = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  setup: TurnSetup
): Promise<string> => {
  if (setup.agentThreadId) {
    return setup.agentThreadId;
  }
  // Each orchestrator agent of a thread has its own conversation.
  const agentThreadId = await createThread(ctx, components.agent, {
    title: setup.threadTitle,
  });
  await ctx.runMutation(internal.threadOps.setAgentThreadId, {
    threadId,
    agentThreadId,
    agentKey: setup.specialistKey,
  });
  return agentThreadId;
};

/** In a chat, who the turn speaks as for all of it (its key at the start). */
const chatSpeaker = (chat: boolean, key: string): string | undefined =>
  chat ? key : undefined;

/** Posts one message from the orchestrator taking the turn. */
type PostReply = (text: string) => Promise<void>;

/**
 * How the turn posts its own lines (trailing text, action note): a normal
 * agent message, or in a parked turn a reply that creates no inbox row
 * (orchestratorParked.ts postReply).
 */
const replyPoster =
  (ctx: ActionCtx, scope: ToolScope, parked: boolean): PostReply =>
  async (text) => {
    if (parked) {
      await postParkedReply(ctx, scope.threadId, text);
      return;
    }
    await ctx.runMutation(internal.threadOps.postMessage, {
      threadId: scope.threadId,
      text,
      authorKey: postAuthorOf(scope),
    });
  };

/** The message rules a reply must fit: a chat's (long, markdown) or a task's. */
type CheckReply = (text: string) => string;

const replyCheck = (chat: boolean): CheckReply =>
  chat ? checkChatMessage : checkOrchestratorMessage;

/** Posts the model's final plain text only when it fits the message rules. */
const handleTrailingText = async (
  post: PostReply,
  text: string,
  scope: ToolScope,
  check: CheckReply
) => {
  const trimmed = text.trim();
  if (!trimmed) {
    return;
  }
  console.info(
    `orchestrator ended with plain text: ${trimmed.slice(0, LOG_TEXT_MAX)}`
  );
  if (scope.turn.posted > 0 || scope.turn.reportId) {
    return;
  }
  try {
    await post(check(trimmed));
    scope.turn.posted += 1;
  } catch {
    // Too long or a report: it stays in the agent thread and the logs only.
  }
};

/**
 * What an idle lead turn (no tool call even after the nudge) does: post its
 * prose as the reply when a person wrote (`post`), else it failed (`retry`):
 * a worker report or CI event nobody acted on must not be dropped.
 */
export const idleLeadOutcome = (
  text: string,
  eventKinds: readonly string[],
  chat = false
): "post" | "retry" =>
  text.trim().length > 0 && (chat || eventKinds.includes("human-message"))
    ? "post"
    : "retry";

/** How a model step finished (AI SDK `finishReason`). */
type StepFinish = StepResult<ToolSet>["finishReason"];

const EMPTY_TURN_KINDS: Partial<Record<StepFinish, TurnFailureKind>> = {
  length: "output_limit",
  "content-filter": "refused",
};

/**
 * Why a lead turn that wrote nothing and called no tool failed: its output
 * cap ran out (thinking can use all of it), the provider filtered it, or the
 * model sent back an empty reply. Never "did nothing": the model said nothing.
 */
export const emptyTurnKind = (
  finish: StepFinish | undefined
): TurnFailureKind =>
  (finish ? EMPTY_TURN_KINDS[finish] : undefined) ?? "empty_reply";

/** The last step's finish reason, if any step ran. */
const lastFinish = (
  steps: readonly Pick<StepResult<ToolSet>, "finishReason">[]
): StepFinish | undefined => steps.at(-1)?.finishReason;

/** The longest reply a turn may post: a chat's or a task's. */
const messageMaxFor = (chat: boolean): number =>
  chat ? CHAT_MESSAGE_MAX : ORCHESTRATOR_MESSAGE_MAX;

/**
 * An idle reply as posted: the model's own text, line breaks and all (a chat
 * reply is Markdown, and the streamed draft showed it so: flattening it here
 * made the finished message differ from the draft and re-reveal as one plain
 * paragraph). Only a reply over the cap is cut, to whole sentences. A
 * chat's cap counts characters (checkChatMessage), a task's counts each URL
 * as one (messageLength).
 */
export const idleReplyText = (text: string, chat: boolean): string => {
  const trimmed = text.trim();
  const max = messageMaxFor(chat);
  const length = chat ? trimmed.length : messageLength(trimmed);
  return length <= max ? trimmed : clampSummary(trimmed, max);
};

/** The gateway's note when it served another model than asked (llm-gateway.ts). */
const MODEL_FALLBACK_HEADER = "x-handoff-model-fallback";

/** The model-fallback note of the turn's steps, if the gateway sent one. */
export const modelFallbackNote = (
  steps: readonly Pick<StepResult<ToolSet>, "response">[]
): string | undefined => {
  for (const step of steps) {
    const note = step.response.headers?.[MODEL_FALLBACK_HEADER]?.trim();
    if (note) {
      return note;
    }
  }
};

/**
 * Says once in the thread that the subscription served another model than
 * the orchestrator's ("X isn't available on this subscription; using Y").
 */
const noteModelFallback = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  steps: readonly Pick<StepResult<ToolSet>, "response">[]
) => {
  const note = modelFallbackNote(steps);
  if (note) {
    await ctx.runMutation(internal.orchestratorContext.postModelNote, {
      threadId,
      text: `Model: ${note}.`,
    });
  }
};

/**
 * After the model's last step: a turn that still called no tool reports
 * `blocked` (specialist), answers a person with its prose, or fails (lead):
 * `empty_reply` / `output_limit` / `refused` when the model wrote nothing,
 * `no_action` when its prose had nobody to go to; otherwise its trailing
 * text may become the turn's message.
 */
const finishWithText = async (
  ctx: ActionCtx,
  scope: ToolScope,
  text: string,
  options: {
    chat: boolean;
    eventKinds: readonly string[];
    /** How the model's last step finished (an empty turn's cause). */
    finish: StepFinish | undefined;
    label: string;
    post: PostReply;
  }
): Promise<TurnResult> => {
  const { chat, label, post } = options;
  if (!isIdleTurn(scope.turn)) {
    await handleTrailingText(post, text, scope, replyCheck(chat));
    await postActionNote(post, scope);
    return DONE;
  }
  if (scope.agentKey) {
    await reportStalled(ctx, scope, text);
    return DONE;
  }
  if (idleLeadOutcome(text, options.eventKinds, chat) === "post") {
    try {
      await post(idleReplyText(text, chat));
      scope.turn.posted += 1;
      return DONE;
    } catch (error) {
      console.warn(
        `orchestrator turn${label}: idle reply not posted: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (!text.trim()) {
    const kind = emptyTurnKind(options.finish);
    console.warn(
      `orchestrator turn${label}: the model replied with nothing (finish: ${options.finish ?? "none"}) -> ${kind}`
    );
    return failedResult(kind, scope.turn);
  }
  console.warn(
    `orchestrator turn${label}: still no tool call after the nudge: ${text.trim().slice(0, LOG_TEXT_MAX)}`
  );
  return failedResult("no_action", scope.turn);
};

/**
 * A turn whose tool calls were refused and that said nothing leaves one
 * visible line ("Blocked: <last refusal>") instead of going silent.
 */
const postBlockedFallback = async (ctx: ActionCtx, scope: ToolScope) => {
  const { turn } = scope;
  // An approval card speaks for itself: the turn isn't silent.
  const spoke = turn.posted > 0 || turn.reportId || turn.approvalRequested;
  if (!turn.lastRefusal || spoke) {
    return;
  }
  await ctx.runMutation(internal.orchestratorContext.postBlockedStatus, {
    threadId: scope.threadId,
    refusal: turn.lastRefusal,
  });
};

/**
 * The events with the messages they quote made whole: an event row keeps
 * only the start of a long brief or message (orchestratorContext.expandEvents).
 */
const expandEvents = async <
  Event extends TurnEvent & { payload?: WakePayload },
>(
  ctx: ActionCtx,
  threadId: Id<"threads">,
  events: readonly Event[]
): Promise<Event[]> => {
  const activityIdOf = (event: Event) => {
    const id = event.payload?.activityId;
    return (event.kind === "thread-created" ||
      event.kind === "human-message") &&
      typeof id === "string"
      ? id
      : null;
  };
  // Text shorter than the cut is already the whole message.
  const ids = events.flatMap((event) => {
    const id = event.text.length < WAKE_TEXT_MAX ? null : activityIdOf(event);
    return id ? [id] : [];
  });
  if (ids.length === 0) {
    return [...events];
  }
  const bodies: { activityId: string; body: string }[] = await ctx.runQuery(
    internal.orchestratorContext.expandEvents,
    { threadId, activityIds: ids }
  );
  const byId = new Map(bodies.map((row) => [row.activityId, row.body]));
  return events.map((event) => {
    const id = activityIdOf(event);
    const body = id ? byId.get(id) : undefined;
    return body === undefined
      ? event
      : { ...event, text: expandEventText(event.text, body) };
  });
};

const WAITING_PREFIX = /^(?:wait(?:ing)?\b\s*)?(?:(?:for|on)\b\s*)?/iu;
const TRAILING_PUNCTUATION = /[.!\s]+$/u;
const WAIT_REASON_MAX = 120;

/**
 * "Waiting for <reason>." from the wait tool's reason ("@fixer to report",
 * "Waiting on CI"), or null when there is none.
 */
export const waitingLine = (reason: string | undefined): string | null => {
  const what = clipLine(
    (reason ?? "")
      .trim()
      .replace(WAITING_PREFIX, "")
      .replace(TRAILING_PUNCTUATION, ""),
    WAIT_REASON_MAX
  );
  return what ? `Waiting for ${what}.` : null;
};

/**
 * The note for a turn that changed something but said nothing: what it did
 * ("Sent it to @fixer.") plus what it now waits for, so people never watch
 * a silent orchestrator. Null when nothing changed or it already posted.
 */
export const actionNote = (turn: ToolScope["turn"]): string | null => {
  if (turn.posted > 0 || turn.reportId || turn.actions.length === 0) {
    return null;
  }
  const waiting = turn.waited ? waitingLine(turn.waitReason) : null;
  return clipLine(
    [...turn.actions, ...(waiting ? [waiting] : [])].join(" "),
    ORCHESTRATOR_MESSAGE_MAX
  );
};

/**
 * A turn that delegated, handed off, opened or merged a PR, asked for an
 * approval or changed a role but said nothing gets one short line saying
 * what it did and what it waits for, so people see the move in the chat,
 * not only as a card.
 */
const postActionNote = async (post: PostReply, scope: ToolScope) => {
  const { turn } = scope;
  const text = actionNote(turn);
  if (!text) {
    return;
  }
  try {
    await post(text);
    turn.posted += 1;
  } catch (error) {
    console.warn(
      `orchestrator action note not posted: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

/**
 * What the turn's last model request carried, by kind (contextBreakdown.ts);
 * undefined when no request was made or it can't be measured.
 */
const requestBreakdown = (
  last: { inputTokens?: number; request?: ModelRequest },
  options: {
    gateway: boolean;
    outputReserve: number;
    slug: string;
    state: string | undefined;
  }
): ContextBreakdown | undefined => {
  if (!last.request) {
    return;
  }
  try {
    const window = modelContextWindow(options.slug, options.gateway);
    return contextBreakdown(
      measureRequest(last.request, { state: options.state }),
      {
        contextWindow: window ?? DEFAULT_CONTEXT_WINDOW,
        compactThreshold: historyBudget(window).threshold,
        inputTokens: last.inputTokens,
        outputReserve: options.outputReserve,
      }
    );
  } catch (error) {
    console.warn(
      `context breakdown not measured: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

/**
 * [token cost] Records a turn's usage (orchestratorTurnStats) from every step
 * it finished and returns its cost; nothing when no step finished.
 */
const recordTurnStats = async (
  ctx: ActionCtx,
  args: {
    threadId: Id<"threads">;
    agentKey: string | undefined;
    at: number;
    modelId: string;
    steps: readonly StepResult<ToolSet>[];
    history: HistoryStats;
    failed: boolean;
    context: ContextBreakdown | undefined;
  }
): Promise<number> => {
  const { steps, history, failed, context, ...rest } = args;
  if (steps.length === 0) {
    return 0;
  }
  const costUsd = stepsCostUsd(steps);
  await ctx.runMutation(internal.orchestratorStats.record, {
    ...rest,
    ...turnUsage(steps),
    costUsd,
    historyChars: history.historyChars,
    historyMessages: history.historyMessages,
    ...(failed ? { failed } : {}),
    ...(context ? { context } : {}),
  });
  return costUsd;
};

/**
 * The turn's Handoff workspace tools access (grant + permission mode); a
 * parked turn's is read-only in Plan only mode (orchestratorParked.ts).
 */
const handoffAccessOf = (
  setup: TurnSetup,
  parked: boolean
): HandoffAccess | undefined =>
  parked ? parkedHandoff(turnHandoffAccess(setup)) : turnHandoffAccess(setup);

const turnHandoffAccess = (setup: TurnSetup): HandoffAccess | undefined => {
  const policy = permissionGate(
    setup.context.thread.permission,
    "workspace_write"
  );
  return setup.context.handoff
    ? {
        grant: setup.context.handoff,
        autonomous: policy === "allow",
        planMode: policy === "refuse",
        organizationId: setup.organizationId,
        threadKey: setup.context.thread.key,
      }
    : undefined;
};

/**
 * The turn's toolset. A normal turn: granted MCP tools, the native tools,
 * the lead's merge and update_thread. A parked turn (Backlog): only the
 * allowlisted native + planning tools (orchestratorParked.ts), no
 * integration MCP tools and no merge. Oversized string inputs are refused
 * either way ([token cost], orchestratorHistory.ts).
 */
/**
 * Which repository kinds the workspace has: only local folders (desktop
 * app) means no pull request, CI or review tools, and merge_local_branch
 * instead of merge_pull_request.
 */
const repoKindsOf = (
  repositories: readonly { direct?: boolean; local?: boolean }[]
): MergeToolKinds => {
  // The desktop app only has local folders, even before the first one; the
  // local merge tool only once one of them is a git repository (a plain
  // folder has nothing to merge).
  const desktop = isDesktop();
  const local = repositories.some(
    (repo) => repo.local === true && repo.direct !== true
  );
  const localOnly =
    desktop ||
    (repositories.length > 0 && repositories.every((repo) => repo.local));
  return { github: !localOnly, local };
};

/** Pull request tools a workspace with only local folders doesn't get. */
const PR_TOOLS = ["open_pull_request", "mark_pr_ready"] as const;

const withoutPrTools = (tools: ToolSet): ToolSet =>
  Object.fromEntries(
    Object.entries(tools).filter(
      ([name]) => !(PR_TOOLS as readonly string[]).includes(name)
    )
  );

/**
 * Task tools a Home chat's lead doesn't get: no status, plan, approvals,
 * assignment, specialists or PR / CI / merge work in a conversation; real
 * work goes through create_task (orchestratorTasks.ts).
 */
export const CHAT_DROPPED_TOOLS: ReadonlySet<string> = new Set([
  "set_status",
  "update_todos",
  "request_approval",
  "assign_thread",
  "suggest_owner",
  "hand_off",
  "handoff_to_agent",
  "recall_specialist",
  "add_department",
  "update_role",
  "note_decision",
  "open_pull_request",
  "mark_pr_ready",
  "merge_pull_request",
  "merge_local_branch",
  "read_ci_failures",
  "read_pr_feedback",
  "update_branch",
]);

/** A chat's toolset: the task tools above dropped. */
export const chatToolset = (tools: ToolSet): ToolSet =>
  Object.fromEntries(
    Object.entries(tools).filter(([name]) => !CHAT_DROPPED_TOOLS.has(name))
  );

const buildTurnTools = async (
  ctx: ActionCtx,
  input: {
    bridge: McpBridgeOptions;
    /** A Home chat's lead (chatToolset + create_task). */
    chat: boolean;
    granted: Promise<TurnTools>;
    parked: boolean;
    repoKinds: MergeToolKinds;
    requestedBy: string | undefined;
    scope: ToolScope;
  }
): Promise<{ mcp: { instructions: string }; tools: ToolSet }> => {
  const { bridge, chat, granted, parked, repoKinds, requestedBy, scope } =
    input;
  const { github } = repoKinds;
  const planning = buildPlanningTools(ctx, {
    ...bridge,
    parked,
    ...(requestedBy ? { requestedBy } : {}),
  });
  if (parked) {
    scope.parked = true;
    return {
      mcp: { instructions: "" },
      tools: guardRefusals(
        guardToolInputs(
          parkedToolset(ctx, scope, {
            ...(github
              ? buildOrchestratorTools(ctx, scope)
              : withoutPrTools(buildOrchestratorTools(ctx, scope))),
            ...planning,
          })
        ),
        scope.turn
      ),
    };
  }
  // Every agent has the web browser (orchestratorBrowser.ts): the same
  // runtime proxy and Ask me first gate as helper agents' runs.
  const [connected, browser] = await Promise.all([
    buildMcpTools(ctx, bridge, granted),
    buildBrowserTools(ctx, bridge),
  ]);
  const mcp = {
    tools: connected.tools,
    instructions: browser.instructions
      ? `${connected.instructions}\n\n${browser.instructions}`
      : connected.instructions,
  };
  const all: ToolSet = {
    ...mcp.tools,
    ...browser.tools,
    ...(github
      ? buildOrchestratorTools(ctx, scope)
      : withoutPrTools(buildOrchestratorTools(ctx, scope))),
    ...buildMergeTools(ctx, bridge, repoKinds),
    ...buildFolderTools(ctx, bridge),
    // move_file (folder routines and the person's added folders), then
    // write/edit/delete_file: each change lands on Activity with its Undo.
    ...buildRoutineFileTools(ctx, bridge),
    ...buildLocalFileTools(ctx, bridge),
    ...buildRoutineAgentTools(ctx, bridge),
    // Local folders only: no CI, no PR reviews, no GitHub branch update.
    ...(github ? buildCiTools(ctx, bridge) : {}),
    ...(github ? buildReviewTools(ctx, bridge) : {}),
    ...(github ? buildGitTools(ctx, bridge) : {}),
    ...buildInspectTools(ctx, bridge),
    ...buildFileTools(ctx, scope),
    ...buildArtifactTools(ctx, scope),
    ...planning,
  };
  return {
    mcp,
    // Every tool, merge_pull_request included: a call refused twice with
    // the same error isn't run a third time (orchestratorTools.guardRefusals).
    tools: guardRefusals(
      guardToolInputs(
        chat
          ? {
              ...chatToolset(all),
              ...buildTaskTools(ctx, bridge, chat),
              ...buildChatSwitchTools(ctx, bridge, chat),
            }
          : all
      ),
      scope.turn
    ),
  };
};

/** The longest streaming draft written: a chat's whole reply, else DRAFT_MAX. */
const draftMaxFor = (chat: boolean): number | undefined =>
  chat ? CHAT_MESSAGE_MAX : undefined;

/**
 * Whether a turn that called no tool gets the one nudge. A chat reply
 * written as plain text is the turn's answer: no nudge.
 */
const needsNudge = (
  turn: ToolScope["turn"],
  text: string,
  chat: boolean
): boolean => isIdleTurn(turn) && !(chat && text.trim().length > 0);

/** A lead turn in a Home chat (orchestratorChat.ts). */
const isChatTurn = (setup: TurnSetup): boolean =>
  setup.specialistKey === undefined && setup.context.thread.kind === "chat";

/** A lead turn on a thread parked in Backlog (status read at turn start). */
const isParkedTurn = (setup: TurnSetup): boolean =>
  setup.specialistKey === undefined &&
  setup.context.thread.status === "backlog";

/** The one re-prompt for a turn that called no tool. */
const idleNudge = (parked: boolean): string =>
  parked ? PARKED_IDLE_NUDGE : IDLE_TURN_NUDGE;

/** The thread state in front of the prompt; a parked turn adds its rules. */
const turnState = (
  setup: TurnSetup,
  parked: boolean,
  requestedBy: string | undefined
): string => {
  const state = turnStateMessage(setup.context);
  if (!parked) {
    return state;
  }
  const person = requestedBy
    ? setup.context.people.find((entry) => entry.userId === requestedBy)
    : undefined;
  const requester = person
    ? {
        name: person.name,
        handle: person.handle,
        ...(person.timezone ? { timezone: person.timezone } : {}),
      }
    : undefined;
  return `${state}\n\n${parkedRules({
    now: Date.now(),
    ...(requester ? { requester } : {}),
  })}`;
};

type TurnEvents = readonly (TurnEvent & {
  /** Files came with the message. */
  files: boolean;
  /** The message @mentions apps. */
  mentions?: boolean;
  payload?: WakePayload;
})[];

/**
 * The events text with the "Apps the person @mentioned" section: each app
 * the waking messages mention, resolved to what it is now (mentions.ts).
 */
const withMentions = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  events: TurnEvents,
  text: string
): Promise<string> => {
  const activityIds = events.flatMap((event) => {
    const id = event.mentions ? mentionsActivityOf(event.payload) : undefined;
    return id ? [id] : [];
  });
  if (activityIds.length === 0) {
    return text;
  }
  try {
    const section = await ctx.runQuery(internal.mentions.forActivities, {
      threadId,
      activityIds,
    });
    return section ? `${text}\n\n${section}` : text;
  } catch (error) {
    console.error(
      `mentions for turn prompt failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return text;
  }
};

/**
 * The turn's opening prompt: long briefs and messages whole, not their event
 * row's first 2,000 characters (orchestratorContext.expandEvents), and
 * [attachments] the files on the waking messages (attachments.ts).
 */
const turnPrompt = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  events: TurnEvents,
  options: { now: number; slug: string }
): Promise<string | ModelMessage[]> => {
  const expanded = await expandEvents(ctx, threadId, events);
  const text = await withMentions(
    ctx,
    threadId,
    events,
    formatEvents(expanded, options.now)
  );
  if (!events.some((event) => event.files)) {
    return text;
  }
  return await withAttachments(ctx, threadId, expanded, text, options.slug);
};

/**
 * Stop (orchestratorStop.ts): a lead turn, the one people talk to, polls
 * whether a person pressed Stop and aborts its clock when they did.
 */
const watchTurnStop = (
  ctx: ActionCtx,
  args: {
    clock: ReturnType<typeof createTurnClock>;
    specialistKey: string | undefined;
    threadId: Id<"threads">;
    turnSeq: number | undefined;
  }
) => {
  const { clock, specialistKey, threadId, turnSeq } = args;
  if (turnSeq === undefined) {
    return null;
  }
  return watchForStop({
    check: () =>
      ctx.runQuery(internal.orchestratorStop.stopRequested, {
        threadId,
        turnSeq,
        ...(specialistKey ? { agentKey: specialistKey } : {}),
      }),
    onStop: () => clock.stop(),
  });
};

/** The model loop threw: why, logged, as a failed turn's result. */
const loopFailed = (
  error: unknown,
  args: {
    clock: ReturnType<typeof createTurnClock>;
    label: string;
    modelFailed: boolean;
    scope: ToolScope;
  }
): TurnResult => {
  const { clock, label, scope } = args;
  const message = error instanceof Error ? error.message : String(error);
  const timedOut = clock.timedOut();
  const kind = turnFailureKind(error, {
    timedOut,
    inTool: (scope.turn.toolsRunning ?? 0) > 0,
    fromModel: args.modelFailed,
  });
  // Raw provider detail goes to the logs only; the thread gets one
  // sentence when the turn is retried or escalated (orchestratorWake.ts).
  console.error(
    `orchestrator turn${label} failed (${kind}${timedOut ? `, ${timedOut} timeout` : ""}): ${message}`
  );
  return failedResult(kind, scope.turn);
};

/**
 * A turn a person stopped: the reply it was writing (when it posted none
 * yet) is posted as far as it got, then a "stopped" line. Its events count
 * as handled, so nothing retries it.
 */
const endStopped = async (
  ctx: ActionCtx,
  scope: ToolScope,
  args: {
    agentKey: string;
    chat: boolean;
    drafts: ReturnType<typeof createDraftReporter>;
    label: string;
  }
): Promise<TurnResult> => {
  const partial =
    scope.turn.posted === 0 && !scope.turn.reportId
      ? args.drafts.latest().trim()
      : "";
  await args.drafts.seal();
  console.info(
    `orchestrator turn${args.label}: stopped by a person (${partial.length} chars kept)`
  );
  await ctx.runMutation(internal.orchestratorStop.recordStopped, {
    threadId: scope.threadId,
    agentKey: args.agentKey,
    ...(partial
      ? { partial: clampSummary(partial, messageMaxFor(args.chat)) }
      : {}),
  });
  const actedTools = actedToolsOf(scope.turn);
  return { outcome: "done", acted: actedTools.length > 0, actedTools };
};

/**
 * Runs one orchestrator turn on `events`: the lead's, or the specialist
 * agent `agentKey`'s (own agent thread, charter, roles, and the
 * `report` tool). Returns how it went (TurnResult); a failure anywhere is a
 * failed turn that says whether it acted, so the caller can retry it.
 */
export const runOrchestratorTurn = async (
  ctx: ActionCtx,
  threadId: Id<"threads">,
  events: TurnEvents,
  options: {
    agentKey?: string;
    /** Already loading (`loadSetup`). */
    setup: Promise<TurnSetup | null>;
    /** Already loading (`loadTurnTools`). */
    granted: Promise<TurnTools>;
    /** The turn's number: a lead turn watches for Stop (orchestratorStop.ts). */
    turnSeq?: number;
  }
): Promise<TurnResult> => {
  const { agentKey, granted, setup, turnSeq } = options;
  const turn = newTurnState();
  try {
    return await runTurn(ctx, {
      threadId,
      events,
      granted,
      setup,
      turn,
      turnSeq,
    });
  } catch (error) {
    console.error(
      `orchestrator turn${agentKey ? ` (@${agentKey})` : ""} failed outside the model: ${error instanceof Error ? error.message : String(error)}`
    );
    return failedResult(causeOfThrown(error), turn);
  }
};

/** The live line: the newest running step; between steps the model thinks. */
const liveLineOf = (
  progress: Pick<ReturnType<typeof createTurnProgress>, "latest">
): { label: string; phase: LivePhase } => {
  const step = progress.latest();
  if (step?.running) {
    return step;
  }
  return { label: LIVE_THINKING_LABEL, phase: "thinking" };
};

/** Ends the turn's steps; they're kept only for a turn people saw. */
const finishedWork = (
  progress: Pick<ReturnType<typeof createTurnProgress>, "finish" | "snapshot">,
  seen: boolean
): { endedAt?: number; work?: TurnWork } => {
  const endedAt = progress.finish();
  return seen ? { endedAt, work: progress.snapshot() } : {};
};

/** A tool call starting to stream is a visible move (not a quiet wait). */
const opensVisibleTool = (chunk: ProgressChunk): boolean =>
  chunk.type === "tool-input-start" &&
  chunk.toolName !== undefined &&
  chunk.toolName !== "" &&
  !QUIET_TOOLS.has(chunk.toolName);

const runTurn = async (
  ctx: ActionCtx,
  args: {
    events: TurnEvents;
    granted: Promise<TurnTools>;
    setup: Promise<TurnSetup | null>;
    threadId: Id<"threads">;
    turn: ToolScope["turn"];
    turnSeq: number | undefined;
  }
): Promise<TurnResult> => {
  const { threadId, events, turnSeq } = args;
  const setup = await args.setup;
  if (!setup || setup.orchestratorPaused) {
    return DONE;
  }
  const endpoint = modelEndpoint();
  if (!endpoint) {
    // A person has to configure it: escalated, the events stay queued.
    return failedResult("not_configured", null);
  }
  // [parked turn] A lead turn on a thread parked in Backlog is a planning
  // conversation (orchestratorParked.ts): an allowlisted toolset built here,
  // on the server, whatever the prompt says.
  const parked = isParkedTurn(setup);
  // [Home chat] The lead in a chat: conversational prompt, long markdown
  // replies, no task ceremony; real work goes to create_task.
  const chat = isChatTurn(setup);
  // A turn someone expects an answer to is shown from the start (the wake
  // already marked the agent working). Any other turn writes no live row
  // until the model's first visible move (a tool call other than `wait`);
  // that first write also marks the agent working. A turn that only waits
  // shows nothing (orchestratorWake.ts).
  let visible = turnShowsAtStart(events.map((event) => event.kind));
  let markOnWrite = !visible;
  // Both reporters write the agent's one live row: in turn, so they never
  // conflict with each other.
  const agentKey = setup.context.lead.key;
  const inTurn = createSerial();
  // The turn's tools, once built: each tool's step label comes from its own
  // definition (orchestratorProgress.ts activityOf).
  let toolDefs: Record<string, ToolActivity> = {};
  // The steps people see, from what really happens in the model's stream:
  // reasoning, text, a tool call streaming in, a tool starting and ending.
  const progress = createTurnProgress({
    quiet: QUIET_TOOLS,
    labelFor: (name, input) =>
      activityOf(name, toolDefs[name], knownLiveLabel(name, input)?.label),
    onChange: () => showProgress(),
  });
  const live = createLiveReporter({
    snapshot: () => progress.snapshot(),
    write: async (step, work) => {
      const mark = markOnWrite;
      markOnWrite = false;
      await inTurn(() =>
        ctx.runMutation(internal.threadOps.setLive, {
          threadId,
          agentKey,
          live: step,
          ...(work ? { work } : {}),
          ...(mark ? { visible: true } : {}),
          ...(turnSeq === undefined ? {} : { turnSeq }),
        })
      );
    },
  });
  const showStep = (phase: LivePhase, line: string) => {
    if (visible) {
      live.report(phase, line);
    }
  };
  /** The live line follows the newest step; between steps the model thinks. */
  const showProgress = () => {
    const line = liveLineOf(progress);
    showStep(line.phase, line.label);
  };
  // The reply streaming in (orchestratorLive.ts createDraftCapture), written
  // to the agent's live row so people watch it being written.
  const drafts = createDraftReporter({
    max: draftMaxFor(chat),
    write: async (draft) => {
      await inTurn(() =>
        ctx.runMutation(internal.threadOps.setDraft, {
          threadId,
          agentKey,
          draft,
          ...(turnSeq === undefined ? {} : { turnSeq }),
        })
      );
    },
  });
  const clock = createTurnClock({
    onIdle: () => {
      showStep("thinking", LIVE_IDLE_LABEL);
    },
  });
  const stopWatch = watchTurnStop(ctx, {
    clock,
    specialistKey: setup.specialistKey,
    threadId,
    turnSeq,
  });
  const scope: ToolScope = {
    threadId,
    agentKey: setup.specialistKey,
    onTool: (name, input) => {
      clock.step();
      visible ||= !QUIET_TOOLS.has(name);
      // The stream already put this call's step up (onToolExecutionStart);
      // a call made outside the stream (a parked turn's post) shows as is.
      if (progress.latest()?.running) {
        showProgress();
      } else if (visible) {
        live.tool(name, input);
      }
    },
    turn: args.turn,
    beforePost: () => drafts.seal(),
    selfKey: setup.context.lead.key,
    speakerKey: chatSpeaker(chat, setup.context.lead.key),
    chat,
    handoff: handoffAccessOf(setup, parked),
    // Teams under teams (orgChartModel.ts): a department lead hands off to
    // its own teams; a business manager also adds departments.
    hasTeams: setup.context.specialists.length > 0,
    ...(setup.managerSlug ? { managerSlug: setup.managerSlug } : {}),
    describeState: async () => {
      const fresh = await loadSetup(ctx, threadId, setup.specialistKey);
      return fresh ? buildTurnState(fresh.context) : "The thread is gone.";
    },
  };
  // [orchestrator MCP] granted MCP tools + the lead's merge tool
  // (orchestratorMcp.ts, orchestratorMerge.ts).
  const bridge = {
    threadId,
    agentKey: setup.specialistKey,
    turn: scope.turn,
    timeLeft: () => clock.timeLeft(),
    report: (text: string) => {
      clock.step();
      visible = true;
      // The running tool says what it does: its step takes that label.
      if (progress.relabel(text)) {
        showProgress();
      } else {
        live.report("tool", text);
      }
    },
  };
  const requestedBy = lastRequester(events);
  const slug = toModelSlug(setup.modelId, endpoint.mode === "gateway");
  const now = Date.now();
  // The reads before the model call run together. The prompt's own failure
  // is handled with the model call's (awaited in the try below).
  const firstPrompt = turnPrompt(ctx, threadId, events, { now, slug });
  firstPrompt.catch(() => undefined);
  const [agentThreadId, { mcp, tools }] = await Promise.all([
    ensureAgentThread(ctx, threadId, setup),
    buildTurnTools(ctx, {
      scope,
      bridge,
      chat,
      granted: args.granted,
      parked,
      requestedBy,
      repoKinds: repoKindsOf(setup.context.repositories),
    }),
  ]);
  toolDefs = tools;
  const post = replyPoster(ctx, scope, parked);
  // [token cost] history is sanitized and size-bounded before it is sent;
  // the thread state rides in front of the prompt (never stored), so the
  // system prompt + tools + history prefix stays cacheable across turns.
  const state = turnState(setup, parked, requestedBy);
  const history: HistoryStats = {
    historyChars: 0,
    historyMessages: 0,
    trimmedChars: 0,
  };
  // Tool calls of this turn the output cap cut off (toolCallCutOff.ts).
  const cutOffs = createToolCallCutOffs();
  const tooManyCutOffs = () => cutOffs.count >= MAX_CUT_OFF_CALLS;
  // Each step may write as much as the model can, within bounds.
  const maxOutputTokens = orchestratorMaxOutputTokens(
    slug,
    endpoint.mode === "gateway"
  );
  // Every finished step, also of a turn that fails later (cost + usage).
  const doneSteps: StepResult<ToolSet>[] = [];
  // The turn's latest model request as sent and, once its step finished,
  // the provider's input tokens for it (the context card).
  const lastRequest: { inputTokens?: number; request?: ModelRequest } = {};
  // [memory] past turns as the agent's compacted memory (historyMemory.ts):
  // past the model's threshold the older part is summarized by this same
  // model, shown as a step; any failure sends today's clipped history.
  let endCompaction: ReturnType<typeof progress.begin> | undefined;
  const memory = convexMemoryDeps(ctx, {
    agentThreadId,
    threadId,
    modelId: slug,
    budget: historyBudget(
      modelContextWindow(slug, endpoint.mode === "gateway")
    ),
    signal: clock.signal,
    timeoutMs: () => compactionTimeoutMs(clock.timeLeft()),
    summarize: async ({ system, prompt, signal }) => {
      const result = await generateText({
        model: openRouterModel(endpoint, slug, setup.reasoningEffort),
        system,
        prompt,
        maxOutputTokens,
        temperature: orchestratorTemperature(slug),
        abortSignal: signal,
      });
      // Its cost and usage count with the turn's.
      doneSteps.push(...(result.steps as StepResult<ToolSet>[]));
      return { text: result.text, finishReason: result.finishReason };
    },
    onCompactionStart: () => {
      clock.step();
      visible = true;
      endCompaction = progress.begin(COMPACTING_LABEL);
      showProgress();
    },
    onCompactionEnd: ({ ok }) => {
      clock.step();
      endCompaction?.(compactionStepEnd(ok));
      endCompaction = undefined;
      showProgress();
    },
  });
  const agent = new Agent<object, ToolSet>(components.agent, {
    name: setup.context.lead.name,
    languageModel: languageModel(
      endpoint,
      slug,
      setup.reasoningEffort,
      cutOffs,
      (request) => {
        lastRequest.request = request;
        lastRequest.inputTokens = undefined;
      }
    ),
    // The memory reads the thread itself (since its cut point).
    contextOptions: { recentMessages: 0 },
    contextHandler: createHistoryContextHandler(
      history,
      () => state,
      replayInto(memory, history)
    ),
  });
  let costUsd = 0;
  // Why the turn failed (its limit headers go to the usage meter).
  let turnError: unknown;
  let finished = false;
  let outcome: TurnResult = DONE;
  // Set when the model call itself failed (failure attribution).
  let modelFailed = false;
  const label = setup.specialistKey ? ` (@${setup.specialistKey})` : "";
  const captureDraft = createDraftCapture({
    limit: messageMaxFor(chat),
    reporter: drafts,
    canShow: () => scope.turn.posted === 0 && !scope.turn.reportId,
    onWriting: () => {
      visible = true;
      showProgress();
    },
  });
  /** The stream's own events, as steps (orchestratorProgress.ts). */
  const trackChunk = (chunk: ProgressChunk) => {
    visible ||= opensVisibleTool(chunk);
    progress.chunk(chunk);
  };
  try {
    const generate = async (prompt: string | ModelMessage[]) => {
      // Streamed so the reply can be shown as it's written; the stream's own
      // errors (an error part, an abort) are rethrown like generateText's.
      let streamError: { error: unknown } | undefined;
      const stepsBefore = doneSteps.length;
      const result = await agent.streamText(
        ctx,
        { threadId: agentThreadId },
        {
          instructions: cacheableInstructions(
            `${buildInstructions(setup.context)}${mcp.instructions}`,
            slug
          ),
          prompt,
          tools,
          toolChoice: toolChoiceFor(setup.modelId, endpoint.mode === "gateway"),
          // [token cost] bounded output (the model's own max, within
          // orchestratorOutputCap's bounds); malformed or cut-off calls get
          // a short error instead of their raw input; this turn's own steps
          // are clipped.
          maxOutputTokens,
          temperature: orchestratorTemperature(slug),
          repairToolCall: refuseInvalidToolCallWith(cutOffs),
          prepareStep: ({
            messages,
            initialMessages,
            stepNumber,
            steps: stepsSoFar,
          }) => {
            const clipped = clipTurnMessages(messages, initialMessages.length);
            // The last step may only wait (or report): every turn ends
            // waiting; the one before may only speak or end.
            const final = finalStepOverride(
              stepNumber,
              scope.turn,
              Boolean(setup.specialistKey)
            );
            noteStepCap(scope.turn, final, stepsSoFar.at(-1));
            if (final && stepNumber >= MAX_STEPS - 1) {
              scope.turn.finalStep = true;
            }
            if (!(clipped || final)) {
              return Promise.resolve(undefined);
            }
            return Promise.resolve({
              ...(clipped ? { messages: clipped } : {}),
              ...(final ?? {}),
            });
          },
          // A refused wait (nothing would wake it) doesn't end the turn; a
          // second call cut off by the output cap does (no retry loop).
          stopWhen: [
            () => scope.turn.waited,
            tooManyCutOffs,
            isStepCount(MAX_STEPS),
            // Ends between steps before the turn's time runs out mid-call.
            ({ steps: stepsSoFar }) =>
              outOfTurnTime(clock.timeLeft(), scope.turn, stepsSoFar.at(-1)),
          ],
          abortSignal: clock.signal,
          onStepFinish: (step) => {
            doneSteps.push(step);
            lastRequest.inputTokens = step.usage?.inputTokens;
            clock.step();
            progress.stepDone();
            showProgress();
          },
          onChunk: ({ chunk }) => {
            clock.alive();
            trackChunk(chunk);
            captureDraft(chunk);
          },
          // The tools that really run, as they start and end.
          onToolExecutionStart: progress.onToolExecutionStart,
          onToolExecutionEnd: progress.onToolExecutionEnd,
          onError: ({ error }) => {
            streamError ??= { error };
          },
        }
      );
      await result.consumeStream();
      // Checked before reading the result: a failed stream resolves `steps`
      // with the steps before the error (or rejects with a generic "no
      // output" error), which would hide the real cause.
      if (clock.signal.aborted) {
        throw clock.signal.reason;
      }
      if (streamError) {
        const written = textInsteadOfToolCall(streamError.error);
        if (written !== null) {
          await drafts.flush();
          return { steps: doneSteps.slice(stepsBefore), text: written };
        }
        modelFailed = true;
        throw streamError.error;
      }
      const steps = await result.steps;
      const text = await result.text;
      await drafts.flush();
      return { steps, text };
    };
    showStep("thinking", LIVE_START_LABEL);
    const opening = await firstPrompt;
    const first = await generate(opening);
    const steps = [...first.steps];
    let text = withoutTurnEnd(first.text);
    // A reply cut off by the output cap would be cut off again: no nudge.
    if (
      needsNudge(scope.turn, text, chat) &&
      !(text.trim() === "" && lastFinish(first.steps) === "length") &&
      !tooManyCutOffs()
    ) {
      // No tool call at all ("1 steps, tools []"): nudge once in this turn.
      console.info(
        `orchestrator turn${label}: no tool call, nudging once: ${text.trim().slice(0, LOG_TEXT_MAX)}`
      );
      const retry = await generate(idleNudge(parked));
      steps.push(...retry.steps);
      text = withoutTurnEnd(retry.text);
    }
    costUsd = stepsCostUsd(steps);
    await noteModelFallback(ctx, threadId, steps);
    outcome = await finishWithText(ctx, scope, text, {
      chat,
      eventKinds: events.map((event) => event.kind),
      // Calls cut off again and again: the output cap, said so.
      finish: tooManyCutOffs() ? "length" : lastFinish(steps),
      label,
      post,
    });
    if (outcome.outcome === "done") {
      await postBlockedFallback(ctx, scope);
    }
    outcome = goesOnIfCut(outcome, scope.turn);
    finished = true;
    console.info(
      `orchestrator turn${label}: ${steps.length} steps, tools [${scope.turn.toolCalls.join(", ")}], ${scope.turn.waited ? `waiting: ${scope.turn.waitReason ?? ""}` : "no wait"}, $${costUsd.toFixed(4)}, ${formatTurnUsage(turnUsage(steps))}, cap ${maxOutputTokens} tokens${cutOffs.count > 0 ? ` (${cutOffs.count} calls cut off)` : ""}, ${historyNote(history)}${cutNote(scope.turn)}`
    );
  } catch (error) {
    turnError = error;
    // A person pressed Stop: not a failure. Keep what was written.
    finished = clock.stopped();
    outcome = finished
      ? await endStopped(ctx, scope, { agentKey, chat, drafts, label })
      : loopFailed(error, { clock, label, modelFailed, scope });
  } finally {
    stopWatch?.dispose();
    clock.dispose();
    await drafts.seal();
    // [token cost] usage stats; a failed turn still pays for its steps.
    costUsd = await recordTurnStats(ctx, {
      threadId,
      agentKey: setup.specialistKey,
      at: now,
      modelId: slug,
      steps: doneSteps,
      history,
      failed: !finished,
      context: requestBreakdown(lastRequest, {
        state,
        slug,
        gateway: endpoint.mode === "gateway",
        outputReserve: maxOutputTokens,
      }),
    });
    await recordTurnUsage(ctx, {
      costUsd,
      gateway: endpoint.mode === "gateway",
      orchestratorId: setup.orchestratorId,
      organizationId: setup.organizationId,
      slug,
      steps: doneSteps,
      ...(turnError === undefined ? {} : { error: turnError }),
    });
    const finalWork = finishedWork(progress, visible);
    await live.stop();
    // The final steps go with the clear: the chat folds them into "Worked
    // for …" above the reply (only for a turn people saw).
    await ctx.runMutation(internal.threadOps.setLive, {
      threadId,
      agentKey,
      ...finalWork,
    });
    if (costUsd > 0) {
      await ctx.runMutation(internal.threadOps.recordCost, {
        threadId,
        deltaUsd: costUsd,
        agentKey: setup.context.lead.key,
      });
    }
    if (scope.turn.reportId) {
      await ctx.runMutation(internal.threadOps.refreshReportCost, {
        reportId: scope.turn.reportId,
      });
    }
  }
  return outcome;
};
