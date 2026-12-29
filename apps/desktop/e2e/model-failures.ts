/**
 * The orchestrator's model failing, every way a subscription turn can (run.ts,
 * fake-llm.ts): a Home chat message carrying one of the FAILURES marks gets
 * that failure back from the stand-in model instead of an answer, and the
 * chat must say what went wrong in words a person can act on, never "the
 * turn ended without doing anything" (the line a real Claude subscription
 * showed for every message when its thinking used up the reply's output cap).
 */
// biome-ignore lint/correctness/noUndeclaredDependencies: installed by the e2e workflow (and preinstalled in dev containers).
import type { Page } from "playwright";
import type { ChatRequest } from "./lib/openai-fake.ts";
import { conversationText, usage } from "./lib/openai-fake.ts";

interface Failure {
  /** The stand-in model's answer. */
  answer: (request: ChatRequest) => Response;
  /** What the chat says (a part of the line). */
  shows: string;
}

const SSE_HEADERS = { "content-type": "text/event-stream" };

const chunk = (
  request: ChatRequest,
  delta: Record<string, unknown>,
  finishReason: string | null = null
) => ({
  id: "chatcmpl-e2e-fail",
  object: "chat.completion.chunk",
  created: Math.floor(Date.now() / 1000),
  model: request.model,
  choices: [{ index: 0, delta, finish_reason: finishReason }],
  ...(finishReason ? { usage } : {}),
});

const sse = (chunks: unknown[], done = true): Response =>
  new Response(
    `${chunks.map((data) => `data: ${JSON.stringify(data)}\n\n`).join("")}${done ? "data: [DONE]\n\n" : ""}`,
    { headers: SSE_HEADERS }
  );

const httpError = (
  status: number,
  message: string,
  headers: Record<string, string> = {}
): Response =>
  Response.json(
    { error: { message, type: "error", code: status } },
    { status, headers }
  );

const TWO_HOURS_S = 2 * 60 * 60;

/** Each failure, by the mark a chat message carries. */
export const FAILURES: Record<string, Failure> = {
  "FAIL-EMPTY": {
    shows: "The model sent back an empty reply; retrying in",
    answer: (request) =>
      sse([
        chunk(request, { role: "assistant", content: "" }),
        chunk(request, {}, "stop"),
      ]),
  },
  // What the Claude subscription did: it thought until the output cap.
  "FAIL-THINKING-CAP": {
    shows: "The model used up its output limit before it replied",
    answer: (request) =>
      sse([
        chunk(request, { role: "assistant", content: "" }),
        chunk(request, { reasoning: "The person says hi. I should..." }),
        chunk(request, {}, "length"),
      ]),
  },
  "FAIL-SIGNED-OUT": {
    shows: "sign-in expired or was signed out",
    answer: () => httpError(401, "OAuth token has expired."),
  },
  "FAIL-NO-MODEL": {
    shows: "model isn't available on this AI subscription",
    answer: () => httpError(404, "model: claude-sonnet-5-6"),
  },
  "FAIL-USAGE-LIMIT": {
    shows: "usage limit is reached until it resets",
    answer: () =>
      httpError(429, "Usage limit reached.", {
        "retry-after": String(TWO_HOURS_S),
      }),
  },
  // The gateway's answer when the provider's stream breaks off mid-way.
  "FAIL-CUT": {
    shows: "The model provider had an error; retrying in",
    answer: (request) =>
      sse([
        chunk(request, { role: "assistant", content: "" }),
        chunk(request, { content: "Hey, I" }),
        {
          error: {
            message: "Anthropic stream ended before message_stop",
            code: 502,
          },
        },
      ]),
  },
};

/** The failure a lead request's conversation asks for, if any. */
export const failureFor = (request: ChatRequest): Response | undefined => {
  const asked = conversationText(request.messages);
  const mark = Object.keys(FAILURES).find((key) => asked.includes(key));
  return mark ? FAILURES[mark]?.answer(request) : undefined;
};

const STEP_TIMEOUT_MS = 180_000;
const NOTHING_DONE = "ended without doing anything";

/**
 * Each failure in its own Home chat: the chat names the cause, and never
 * says the turn did nothing.
 */
export const checkModelFailures = async (
  page: Page,
  web: string,
  step: (text: string) => void
) => {
  for (const [mark, failure] of Object.entries(FAILURES)) {
    step(`Home chat: a model failure (${mark}) says "${failure.shows}"`);
    // biome-ignore lint/performance/noAwaitInLoops: one chat at a time.
    await page.goto(`${web}/dashboard`);
    const message = page.getByLabel("Message Handoff");
    await message.fill(`yo yo ${mark}`);
    await message.press("Enter");
    await page.waitForURL((url) => url.pathname.startsWith("/chat/"), {
      timeout: STEP_TIMEOUT_MS,
    });
    await page
      .getByText(failure.shows, { exact: false })
      .first()
      .waitFor({ timeout: STEP_TIMEOUT_MS });
    if ((await page.getByText(NOTHING_DONE, { exact: false }).count()) > 0) {
      throw new Error(`${mark}: the chat says the turn did nothing`);
    }
  }
};
