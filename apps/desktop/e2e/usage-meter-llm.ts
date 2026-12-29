/**
 * The scripted model for usage-meter.ts. Every answer carries token usage
 * (openai-fake.ts `usage`: 100 in, 20 out) and the plan-limit headers the
 * real local gateway passes through from the provider, picked by what the
 * person wrote in the chat:
 * - USAGE_OK_ASK: Claude's 5-hour window at 35%, weekly at 12%;
 * - USAGE_WARN_ASK: the 5-hour window at 86% (`allowed_warning`);
 * - USAGE_LIMIT_ASK: a 429 with the 5-hour window rejected, resetting in two
 *   hours, for as long as the orchestrator asks a Claude model;
 * - a request for a ChatGPT (`openai-codex/…`) model answers with Codex's
 *   own windows (`x-codex-primary-*`), so a switch to ChatGPT shows.
 * `models` lists every model asked for, in order.
 * No real model is involved.
 */
import type { ChatRequest } from "./lib/openai-fake.ts";
import {
  conversationText,
  serveChatCompletions,
  stepResponse,
} from "./lib/openai-fake.ts";

export const USAGE_OK_ASK = "USAGE-OK: say hello";
export const USAGE_WARN_ASK = "USAGE-WARN: say hello again";
export const USAGE_LIMIT_ASK = "USAGE-LIMIT: one more time";
export const USAGE_AFTER_ASK = "USAGE-AFTER: are you still there?";
export const OK_REPLY = "Hello from the usage test.";
export const WARN_REPLY = "Hello again from the usage test.";
export const AFTER_REPLY = "Still here, now on ChatGPT.";
/** The 5-hour window resets this long after the limit is hit. */
export const RESET_AFTER_S = 2 * 60 * 60;
const WEEK_RESET_S = 4 * 24 * 60 * 60;
const HTTP_TOO_MANY = 429;

const nowS = () => Math.floor(Date.now() / 1000);

const claudeHeaders = (
  fiveHour: number,
  status: "allowed" | "allowed_warning" | "rejected"
): Record<string, string> => {
  const reset = String(nowS() + RESET_AFTER_S);
  return {
    "anthropic-ratelimit-unified-status": status,
    "anthropic-ratelimit-unified-5h-status":
      status === "rejected" ? "rejected" : "allowed",
    "anthropic-ratelimit-unified-5h-utilization": String(fiveHour),
    "anthropic-ratelimit-unified-5h-reset": reset,
    "anthropic-ratelimit-unified-7d-status": "allowed",
    "anthropic-ratelimit-unified-7d-utilization": "0.12",
    "anthropic-ratelimit-unified-7d-reset": String(nowS() + WEEK_RESET_S),
    ...(status === "rejected"
      ? {
          "anthropic-ratelimit-unified-reset": reset,
          "anthropic-ratelimit-unified-representative-claim": "five_hour",
        }
      : {}),
  };
};

const codexHeaders = (): Record<string, string> => ({
  "x-codex-primary-used-percent": "18",
  "x-codex-primary-window-minutes": "300",
  "x-codex-primary-reset-after-seconds": "9000",
  "x-codex-secondary-used-percent": "4",
  "x-codex-secondary-window-minutes": "10080",
  "x-codex-secondary-reset-after-seconds": String(WEEK_RESET_S),
});

/** `response` with `extra` headers added (status and body kept). */
const withHeaders = (
  response: Response,
  extra: Record<string, string>,
  model: string
): Response => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(extra)) {
    headers.set(name, value);
  }
  // Like the gateway: the model that answered.
  headers.set("x-handoff-model", model);
  return new Response(response.body, { status: response.status, headers });
};

export const startUsageMeterLlm = (port: number) => {
  const models: string[] = [];
  const answer = (request: ChatRequest, signal: AbortSignal): Response => {
    models.push(request.model);
    const said = conversationText(request.messages);
    if (request.model.startsWith("openai-codex/")) {
      return withHeaders(
        stepResponse(request, { text: AFTER_REPLY }, signal),
        codexHeaders(),
        request.model
      );
    }
    if (said.includes(USAGE_LIMIT_ASK)) {
      return withHeaders(
        Response.json(
          {
            error: {
              message:
                "This request would exceed your account's rate limit (5-hour limit reached).",
              type: "rate_limit_error",
              code: HTTP_TOO_MANY,
            },
          },
          { status: HTTP_TOO_MANY }
        ),
        claudeHeaders(1, "rejected"),
        request.model
      );
    }
    if (said.includes(USAGE_WARN_ASK)) {
      return withHeaders(
        stepResponse(request, { text: WARN_REPLY }, signal),
        claudeHeaders(0.86, "allowed_warning"),
        request.model
      );
    }
    return withHeaders(
      stepResponse(request, { text: OK_REPLY }, signal),
      claudeHeaders(0.35, "allowed"),
      request.model
    );
  };
  const server = serveChatCompletions(port, answer);
  return { ...server, models };
};
