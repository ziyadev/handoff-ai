import { describe, expect, test } from "bun:test";
import {
  ACCOUNT_DEFAULT_MODELS,
  AI_ACCOUNT_PROVIDERS,
  accountOfModel,
  isCatalogModel,
  toGatewaySlug,
} from "../convex/orchestratorModels";

// Settings > AI accounts, "Use for Handoff": the account each orchestrator
// model thinks with, and the model each account starts on.

describe("the AI account an orchestrator thinks with", () => {
  test("each account's starting model is in the catalog and maps back to it", () => {
    for (const provider of AI_ACCOUNT_PROVIDERS) {
      const modelId = ACCOUNT_DEFAULT_MODELS[provider];
      expect(isCatalogModel(modelId)).toBe(true);
      expect(accountOfModel(modelId)).toBe(provider);
      // The gateway gets the id as is, so the chosen account answers.
      expect(toGatewaySlug(modelId)).toBe(modelId);
    }
  });

  test("other models of an account, API keys, and GLM / unknown ids", () => {
    expect(accountOfModel("anthropic/claude-opus-5-6")).toBe("anthropic");
    expect(accountOfModel("openai-codex/gpt-6.3-astra")).toBe("openai-codex");
    expect(accountOfModel("openai/gpt-6.2-sol")).toBe("openai-codex");
    expect(accountOfModel("google-antigravity/gemini-4-hydrogen")).toBe(
      "google-antigravity"
    );
    expect(accountOfModel("github-copilot/gpt-6.2-sol")).toBe("github-copilot");
    // GLM and unknown ids run on the gateway's default (Claude).
    expect(accountOfModel("z-ai/glm-5.3")).toBe("anthropic");
    expect(accountOfModel(undefined)).toBe("anthropic");
    expect(accountOfModel("claude-opus-5-5")).toBe("anthropic");
  });
});
