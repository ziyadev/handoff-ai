import { expect, test } from "bun:test";
import type { Api, Model } from "@earendil-works/pi-ai";
import {
  outputCap,
  THINKING_HEADROOM_TOKENS,
} from "../src/local/llm-gateway.ts";

// The gateway's max_tokens: the orchestrator sizes its per-step cap for the
// model it asked for; the gateway adds thinking room and never sends more
// than the served model can write.

const modelWith = (maxTokens: number) => ({ maxTokens }) as Model<Api>;

test("a request's cap passes when the model can write that much", () => {
  expect(outputCap(modelWith(128_000), 32_768, false)).toBe(32_768);
});

test("a cap above the served model's max is clamped to it", () => {
  expect(outputCap(modelWith(16_000), 32_768, false)).toBe(16_000);
});

test("a model that always thinks gets thinking room, within its max", () => {
  expect(outputCap(modelWith(128_000), 32_768, true)).toBe(
    32_768 + THINKING_HEADROOM_TOKENS
  );
  expect(outputCap(modelWith(40_000), 32_768, true)).toBe(40_000);
});

test("no cap asked: none sent; an unknown model max: the request's", () => {
  expect(outputCap(modelWith(128_000), undefined, true)).toBeUndefined();
  expect(outputCap(modelWith(0), 4096, false)).toBe(4096);
});
