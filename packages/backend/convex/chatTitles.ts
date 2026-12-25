import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalAction, internalMutation } from "./_generated/server";
import {
  completeText,
  GATEWAY_FAST_MODEL,
  isGatewayMode,
  OPENROUTER_FAST_MODEL,
} from "./llmGateway";
import { addMonthSpend } from "./orchestratorBudget";
import { toModelSlug } from "./orchestratorModels";
import { isChatThread, TITLE_MAX } from "./threadModel";

// AI chat titles (chats.ts): a new chat shows its first message as the title
// right away (`titleSource: "auto"`); this then asks the fastest, cheapest
// model of the login the lead runs on for a short title and swaps it in
// (`"ai"`), unless the person renamed the chat meanwhile (`"user"`). One
// try, short timeout, never blocks the chat; a failure keeps the placeholder.

/** The title prompt; the desktop e2e's fake model recognizes it by this. */
export const TITLE_SYSTEM_PROMPT = `You name chat conversations. Reply with only a title of 2 to 6 words that says what the person wants, in the same language they wrote in. Use sentence case. No quotes, no emoji, no trailing punctuation, no prefix like "Title:".`;

/** The first message, as much as the title needs. */
const MESSAGE_MAX = 2000;
/** Includes reasoning tokens on models that must reason. */
const MAX_TOKENS = 800;
const TIMEOUT_MS = 10_000;
const TITLE_WORDS_MAX = 8;
const AI_TITLE_MAX = Math.min(TITLE_MAX, 80);

/** Cheapest ChatGPT (Codex) subscription model. */
const CODEX_FAST_MODEL = "openai-codex/gpt-6-luna";
const OPENAI_FAST_MODEL = "openai/gpt-6-luna";
/** The fast models of the Google CLIs (runtime google-cli-provider.ts). */
const GOOGLE_FAST_MODELS: Readonly<Record<string, string>> = {
  "google-antigravity/": "google-antigravity/gemini-helium",
  "google-gemini-cli/": "google-gemini-cli/gemini-3.8-flash",
};

const WRAPPING = /^["'“”‘’`*_\s]+|["'“”‘’`*_\s]+$/gu;
const TITLE_PREFIX = /^(?:chat\s+)?title\s*[:\-–]\s*/iu;
const TRAILING_PUNCTUATION = /[.!?;:,。！？…]+$/u;
const WHITESPACE = /\s+/gu;

/**
 * The fastest model on the login the lead uses: Claude Haiku on a Claude
 * login (the gateway falls back to another signed-in login), the smallest
 * GPT on a ChatGPT one, a fast Gemini on a Google CLI; OpenRouter's fast
 * model off the desktop.
 */
export const titleModelFor = (
  leadModelId: string | undefined,
  gateway: boolean = isGatewayMode()
): string => {
  if (!gateway) {
    return OPENROUTER_FAST_MODEL;
  }
  const slug = toModelSlug(leadModelId, true);
  if (slug.startsWith("openai-codex/")) {
    return CODEX_FAST_MODEL;
  }
  if (slug.startsWith("openai/")) {
    return OPENAI_FAST_MODEL;
  }
  const google = Object.keys(GOOGLE_FAST_MODELS).find((prefix) =>
    slug.startsWith(prefix)
  );
  return google
    ? (GOOGLE_FAST_MODELS[google] ?? GATEWAY_FAST_MODEL)
    : GATEWAY_FAST_MODEL;
};

/** A model answer -> a clean title, or "" when it isn't usable. */
export const cleanTitle = (answer: string): string => {
  const line =
    answer
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part.length > 0) ?? "";
  const title = line
    .replace(TITLE_PREFIX, "")
    .replace(WRAPPING, "")
    .replace(TRAILING_PUNCTUATION, "")
    .replace(WRAPPING, "")
    .replace(WHITESPACE, " ")
    .trim();
  if (title.length === 0 || title.length > AI_TITLE_MAX) {
    return "";
  }
  if (title.split(" ").length > TITLE_WORDS_MAX) {
    return "";
  }
  return title;
};

/** Schedules the title for a chat that just started (chats.create). */
export const scheduleChatTitle = async (
  ctx: MutationCtx,
  chat: Doc<"threads">,
  text: string
): Promise<void> => {
  const message = text.trim().slice(0, MESSAGE_MAX);
  if (message.length === 0) {
    return;
  }
  const lead = await ctx.db.get("orchestrators", chat.leadOrchestratorId);
  await ctx.scheduler.runAfter(0, internal.chatTitles.generate, {
    chatId: chat._id,
    message,
    model: titleModelFor(lead?.modelId),
  });
};

/** Asks the model for the title and saves it (see the file comment). */
export const generate = internalAction({
  args: { chatId: v.id("threads"), message: v.string(), model: v.string() },
  returns: v.null(),
  handler: async (ctx, { chatId, message, model }) => {
    const { costUsd, text } = await completeText({
      model,
      system: TITLE_SYSTEM_PROMPT,
      user: message,
      maxTokens: MAX_TOKENS,
      temperature: 0.2,
      timeoutMs: TIMEOUT_MS,
    });
    const title = cleanTitle(text);
    if (!title) {
      console.warn(
        `chat title: no usable answer from ${model} for ${chatId}${text ? ` (${JSON.stringify(text.slice(0, 80))})` : ""}`
      );
    }
    await ctx.runMutation(internal.chatTitles.apply, {
      chatId,
      title,
      costUsd,
    });
    return null;
  },
});

/** Saves an AI title unless the person named the chat; books its cost. */
export const apply = internalMutation({
  args: { chatId: v.id("threads"), title: v.string(), costUsd: v.number() },
  returns: v.null(),
  handler: async (ctx, { chatId, title, costUsd }) => {
    const chat = await ctx.db.get("threads", chatId);
    if (!(chat && isChatThread(chat))) {
      return null;
    }
    if (costUsd > 0) {
      await addMonthSpend(ctx, chat.leadOrchestratorId, costUsd);
    }
    if (title && chat.titleSource !== "user") {
      // Not `updatedAt`: a new title isn't new activity.
      await ctx.db.patch("threads", chat._id, { title, titleSource: "ai" });
    }
    return null;
  },
});
