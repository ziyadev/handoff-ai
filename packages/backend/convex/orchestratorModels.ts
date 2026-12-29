import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import { GATEWAY_DEFAULT_MODEL, isGatewayMode } from "./llmGateway";
import { teamError } from "./teamModel";

// Orchestrator models (docs/threads-runtime-design.md, "Runtime choice";
// docs/desktop-local-design.md, "LLM gateway"). On a server deployment the
// orchestrator LLM is served by OpenRouter; in the desktop app (LLM_GATEWAY_URL)
// by the local gateway on the user's Claude / ChatGPT / Google subscription.
// `orchestrators.modelId` holds an id from this catalog: an OpenRouter slug
// ("anthropic/claude-opus-5.5") or a subscription model id
// ("anthropic/claude-sonnet-5-6", "openai-codex/gpt-6.2-sol", pi-ai ids).
// Rows written before the catalog hold legacy ids ("claude-opus-5-5"), which
// `toOpenRouterSlug` maps. `toModelSlug` picks the slug for the current mode.

export const DEFAULT_ORCHESTRATOR_MODEL = "z-ai/glm-5.3";

export interface OrchestratorModel {
  id: string;
  label: string;
  provider: string;
  /** Served through OpenRouter, or by a subscription via the local gateway. */
  via: "openrouter" | "subscription";
}

const SUBSCRIPTION_MODELS: readonly OrchestratorModel[] = [
  {
    id: GATEWAY_DEFAULT_MODEL,
    label: "Claude Sonnet 5.6",
    provider: "Claude subscription",
    via: "subscription",
  },
  {
    id: "anthropic/claude-opus-5-6",
    label: "Claude Opus 5.6",
    provider: "Claude subscription",
    via: "subscription",
  },
  {
    id: "anthropic/claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    provider: "Claude subscription",
    via: "subscription",
  },
  {
    id: "openai-codex/gpt-6.2-sol",
    label: "GPT 6.2 Sol",
    provider: "ChatGPT subscription",
    via: "subscription",
  },
  {
    id: "openai-codex/gpt-6.3-astra",
    label: "GPT 6.3 Astra",
    provider: "ChatGPT subscription",
    via: "subscription",
  },
  // Served by the Google CLIs on the computer (runtime google-cli-provider.ts).
  {
    id: "google-antigravity/gemini-4-neon",
    label: "Gemini Neon",
    provider: "Google AI subscription",
    via: "subscription",
  },
  {
    id: "google-antigravity/gemini-4-hydrogen",
    label: "Gemini Hydrogen",
    provider: "Google AI subscription",
    via: "subscription",
  },
  {
    id: "google-gemini-cli/gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro",
    provider: "Gemini CLI",
    via: "subscription",
  },
  {
    id: "google-gemini-cli/gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    provider: "Gemini CLI",
    via: "subscription",
  },
  // GitHub Copilot's own catalog (pi-ai ids), on the user's Copilot plan.
  {
    id: "github-copilot/claude-sonnet-5.5",
    label: "Claude Sonnet 5.5",
    provider: "GitHub Copilot",
    via: "subscription",
  },
  {
    id: "github-copilot/gpt-6.2-sol",
    label: "GPT 6.2 Sol",
    provider: "GitHub Copilot",
    via: "subscription",
  },
];

/**
 * The AI accounts the orchestrators can think with (Settings > AI accounts,
 * "Use for Handoff"), by gateway provider id, and the model each one
 * starts on.
 */
export const ACCOUNT_DEFAULT_MODELS = {
  anthropic: GATEWAY_DEFAULT_MODEL,
  "openai-codex": "openai-codex/gpt-6.2-sol",
  "github-copilot": "github-copilot/claude-sonnet-5.5",
  "google-antigravity": "google-antigravity/gemini-4-neon",
  "google-gemini-cli": "google-gemini-cli/gemini-3.1-pro-preview",
} as const;

export type AiAccountProvider = keyof typeof ACCOUNT_DEFAULT_MODELS;

export const AI_ACCOUNT_PROVIDERS = Object.keys(
  ACCOUNT_DEFAULT_MODELS
) as AiAccountProvider[];

const isAccountProvider = (value: string): value is AiAccountProvider =>
  value in ACCOUNT_DEFAULT_MODELS;

const OPENROUTER_MODELS: readonly OrchestratorModel[] = [
  {
    id: DEFAULT_ORCHESTRATOR_MODEL,
    label: "GLM 5.3",
    provider: "Z.ai",
    via: "openrouter",
  },
  {
    id: "z-ai/glm-5.3-flash",
    label: "GLM 5.3 Flash",
    provider: "Z.ai",
    via: "openrouter",
  },
  {
    id: "anthropic/claude-opus-5.5",
    label: "Claude Opus 5.5",
    provider: "Anthropic",
    via: "openrouter",
  },
  {
    id: "anthropic/claude-sonnet-5.5",
    label: "Claude Sonnet 5.5",
    provider: "Anthropic",
    via: "openrouter",
  },
  {
    id: "anthropic/claude-haiku-5.5",
    label: "Claude Haiku 5.5",
    provider: "Anthropic",
    via: "openrouter",
  },
  {
    id: "anthropic/claude-fable-5.2",
    label: "Claude Fable 5.2",
    provider: "Anthropic",
    via: "openrouter",
  },
];

/** Every model id a row may hold (both modes). */
export const ORCHESTRATOR_MODELS: readonly OrchestratorModel[] = [
  ...OPENROUTER_MODELS,
  ...SUBSCRIPTION_MODELS,
];

/** Ids stored before the OpenRouter catalog -> their OpenRouter slug. */
const LEGACY_MODEL_IDS: Readonly<Record<string, string>> = {
  "claude-opus-5-5": "anthropic/claude-opus-5.5",
  "claude-sonnet-5-5": "anthropic/claude-sonnet-5.5",
  "claude-haiku-5-5": "anthropic/claude-haiku-5.5",
  "claude-fable-5-2": "anthropic/claude-fable-5.2",
  "glm-5-3": DEFAULT_ORCHESTRATOR_MODEL,
};

const CATALOG_IDS = new Set(ORCHESTRATOR_MODELS.map((model) => model.id));
const OPENROUTER_IDS = new Set(OPENROUTER_MODELS.map((model) => model.id));
const SUBSCRIPTION_IDS = new Set(SUBSCRIPTION_MODELS.map((model) => model.id));

/** Subscription model -> the same model on OpenRouter. */
const SUBSCRIPTION_ON_OPENROUTER: Readonly<Record<string, string>> = {
  [GATEWAY_DEFAULT_MODEL]: "anthropic/claude-sonnet-5.5",
  "anthropic/claude-opus-5-6": "anthropic/claude-opus-5.5",
  "anthropic/claude-haiku-5-5": "anthropic/claude-haiku-5.5",
};

/** Providers the local gateway serves (pi-ai ids, plus OpenRouter-style Claude). */
const GATEWAY_PREFIXES = [
  "anthropic/",
  "openai-codex/",
  "openai/",
  "github-copilot/",
  "google-antigravity/",
  "google-gemini-cli/",
];

export const isCatalogModel = (modelId: string) => CATALOG_IDS.has(modelId);

/** Catalog slugs and legacy ids are both accepted on writes. */
export const isKnownOrchestratorModel = (modelId: string) =>
  CATALOG_IDS.has(modelId) || modelId in LEGACY_MODEL_IDS;

/** The OpenRouter slug for a stored model id (unknown -> the default). */
export const toOpenRouterSlug = (modelId: string | undefined): string => {
  const id = modelId?.trim() ?? "";
  if (OPENROUTER_IDS.has(id)) {
    return id;
  }
  return (
    LEGACY_MODEL_IDS[id] ??
    SUBSCRIPTION_ON_OPENROUTER[id] ??
    DEFAULT_ORCHESTRATOR_MODEL
  );
};

/**
 * The model slug sent to the local gateway for a stored id: Claude and GPT
 * ids pass (the gateway maps OpenRouter-style Claude versions itself);
 * anything else (GLM, unknown) runs on the gateway's default model, so its
 * model settings below match the model that answers.
 */
export const toGatewaySlug = (modelId: string | undefined): string => {
  const id = modelId?.trim() ?? "";
  const known = SUBSCRIPTION_IDS.has(id) ? id : (LEGACY_MODEL_IDS[id] ?? id);
  return GATEWAY_PREFIXES.some((prefix) => known.startsWith(prefix))
    ? known
    : GATEWAY_DEFAULT_MODEL;
};

/**
 * The AI account a stored model id thinks with in the desktop app (its
 * gateway provider); GLM and unknown ids run on the gateway's default.
 * `openai/` (API key) counts as ChatGPT's account.
 */
export const accountOfModel = (
  modelId: string | undefined
): AiAccountProvider => {
  const slug = toGatewaySlug(modelId);
  const prefix = slug.slice(0, slug.indexOf("/"));
  if (prefix === "openai") {
    return "openai-codex";
  }
  return isAccountProvider(prefix) ? prefix : "anthropic";
};

/** The slug for a stored model id in this deployment's mode. */
export const toModelSlug = (
  modelId: string | undefined,
  gateway: boolean = isGatewayMode()
): string => (gateway ? toGatewaySlug(modelId) : toOpenRouterSlug(modelId));

/** The model a new orchestrator gets in this deployment's mode. */
export const defaultOrchestratorModel = (
  gateway: boolean = isGatewayMode()
): string => (gateway ? GATEWAY_DEFAULT_MODEL : DEFAULT_ORCHESTRATOR_MODEL);

/** Reasoning models that take an effort: GLM (OpenRouter) and GPT (Codex). */
const takesEffort = (slug: string) =>
  slug.startsWith("z-ai/") ||
  slug.startsWith("openai-codex/") ||
  slug.startsWith("openai/");

/**
 * Whether a model takes a reasoning effort. GLM reasons by default (effort
 * low unless a thread picks another) and GPT models are reasoning models;
 * Claude models keep reasoning off, since an effort would turn extended
 * thinking on, which clashes with the turn's temperature (orchestratorHistory.ts).
 */
export const supportsReasoningEffort = (
  modelId: string | undefined,
  gateway: boolean = isGatewayMode()
) => takesEffort(toModelSlug(modelId, gateway));

/** Validates an orchestrator `modelId` on update (catalog or legacy id). */
export const checkOrchestratorModelId = (value: string): string => {
  const id = value.trim();
  if (!isKnownOrchestratorModel(id)) {
    throw teamError(
      "invalid",
      `Unknown orchestrator model "${id.slice(0, 64)}". Pick one from the list.`
    );
  }
  return id;
};

const modelValidator = v.object({
  id: v.string(),
  label: v.string(),
  provider: v.string(),
  isDefault: v.boolean(),
  /** Takes a reasoning effort (low/medium/high); others run without one. */
  supportsEffort: v.boolean(),
});

/** The models an orchestrator can run on in this mode (default first). */
export const list = query({
  args: {},
  returns: v.array(modelValidator),
  handler: () => {
    // The desktop app offers its subscription models; a server deployment
    // its OpenRouter ones.
    const gateway = isGatewayMode();
    const models = gateway ? SUBSCRIPTION_MODELS : OPENROUTER_MODELS;
    const defaultId = defaultOrchestratorModel(gateway);
    return Promise.resolve(
      models.map(({ id, label, provider }) => ({
        id,
        label,
        provider,
        isDefault: id === defaultId,
        supportsEffort: supportsReasoningEffort(id, gateway),
      }))
    );
  },
});

const MAX_ORCHESTRATORS_PER_RESET = 100;

/**
 * One-off: moves every orchestrator of a workspace to this mode's default model
 * (`bunx convex run orchestratorModels:resetToDefault '{"organizationId":"..."}'`).
 */
export const resetToDefault = internalMutation({
  args: { organizationId: v.string() },
  returns: v.number(),
  handler: async (ctx, { organizationId }) => {
    const rows = await ctx.db
      .query("orchestrators")
      .withIndex("by_organizationId_and_slug", (q) =>
        q.eq("organizationId", organizationId)
      )
      .take(MAX_ORCHESTRATORS_PER_RESET);
    const now = Date.now();
    const modelId = defaultOrchestratorModel();
    let changed = 0;
    for (const row of rows) {
      if (row.modelId === modelId) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: a handful of rows.
      await ctx.db.patch("orchestrators", row._id, {
        modelId,
        updatedAt: now,
        revision: row.revision + 1,
      });
      changed += 1;
    }
    return changed;
  },
});

/**
 * How hard to force tool use. GLM drifts into plain text, so it gets
 * "required"; OpenRouter has no Anthropic endpoint that accepts "required"
 * with `require_parameters` ("No endpoints found that support the provided
 * 'tool_choice' value"), so other models get "auto" and rely on the prompt.
 */
export const toolChoiceFor = (
  modelId: string | undefined,
  gateway: boolean = isGatewayMode()
): "required" | "auto" =>
  toModelSlug(modelId, gateway).startsWith("z-ai/") ? "required" : "auto";

/** The first subscription model a gateway login serves (switching logins). */
export const subscriptionModelOf = (login: string): string | undefined =>
  SUBSCRIPTION_MODELS.find((model) => model.id.startsWith(`${login}/`))?.id;
