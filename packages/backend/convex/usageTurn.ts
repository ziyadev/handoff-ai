import type { StepResult, ToolSet } from "ai";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { turnUsage } from "./orchestratorHistory";
import type { LimitReport } from "./usageModel";
import { loginOfModel, parsePlanLimits } from "./usageModel";

// An orchestrator turn's part of the usage meter (usage.ts): its tokens per
// agent and day, and the plan limits the gateway passed through from the
// provider (on the last step's response, or on a failed call's error).

const ERROR_CHAIN_MAX = 5;
/** The gateway names the model that really answered (after a fallback). */
const MODEL_HEADER = "x-handoff-model";

type Headers = Record<string, string | undefined>;

const isHeaders = (value: unknown): value is Headers =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Response headers of the turn's last step that had any. */
export const stepHeaders = (
  steps: readonly Pick<StepResult<ToolSet>, "response">[]
): Headers | undefined => {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const headers = steps[index]?.response?.headers;
    if (isHeaders(headers)) {
      return headers;
    }
  }
};

/**
 * The response headers and status a failed model call carried (an AI SDK
 * APICallError, possibly wrapped in a RetryError's `lastError` or a
 * `cause`).
 */
export const errorResponse = (
  error: unknown
): { headers: Headers; status?: number } | undefined => {
  let current: unknown = error;
  for (let depth = 0; depth < ERROR_CHAIN_MAX && current; depth += 1) {
    if (typeof current !== "object") {
      return;
    }
    const headers: unknown = Reflect.get(current, "responseHeaders");
    if (isHeaders(headers)) {
      const status: unknown = Reflect.get(current, "statusCode");
      return typeof status === "number" ? { headers, status } : { headers };
    }
    current =
      Reflect.get(current, "lastError") ?? Reflect.get(current, "cause");
  }
};

/** The login that answered: the gateway's model header, else the slug. */
export const turnLogin = (
  headers: Headers | undefined,
  slug: string
): string | undefined => {
  const named = headers?.[MODEL_HEADER];
  return (named ? loginOfModel(named) : undefined) ?? loginOfModel(slug);
};

const limitsOf = (
  response: { headers: Headers; status?: number } | undefined,
  slug: string,
  now: number
): { login: string; report: LimitReport } | undefined => {
  if (!response) {
    return;
  }
  const report = parsePlanLimits(response.headers, {
    now,
    ...(response.status === undefined ? {} : { status: response.status }),
  });
  const login = turnLogin(response.headers, slug);
  return report && login ? { login, report } : undefined;
};

/**
 * Records the turn on its agent's day (when a step finished) and the
 * limits the provider reported. Limits only through the local gateway
 * (`gateway`): OpenRouter's headers are not the user's plan. Never throws.
 */
export const recordTurnUsage = async (
  ctx: ActionCtx,
  input: {
    costUsd: number;
    error?: unknown;
    gateway: boolean;
    orchestratorId: Id<"orchestrators">;
    organizationId: string;
    slug: string;
    steps: readonly StepResult<ToolSet>[];
  }
): Promise<void> => {
  const now = Date.now();
  const failed =
    input.error === undefined ? undefined : errorResponse(input.error);
  const headers = stepHeaders(input.steps);
  const limits = input.gateway
    ? (limitsOf(failed, input.slug, now) ??
      limitsOf(headers ? { headers } : undefined, input.slug, now))
    : undefined;
  try {
    if (input.steps.length > 0) {
      const usage = turnUsage(input.steps);
      await ctx.runMutation(internal.usage.recordTurn, {
        organizationId: input.organizationId,
        agentKey: `orchestrator:${input.orchestratorId}`,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedInputTokens: usage.cachedInputTokens,
        costUsd: input.costUsd,
        ...(limits ? { limits } : {}),
      });
    } else if (limits) {
      await ctx.runMutation(internal.usage.reportLimits, {
        organizationId: input.organizationId,
        ...limits,
      });
    }
  } catch (error) {
    console.warn(
      `usage not recorded: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};
