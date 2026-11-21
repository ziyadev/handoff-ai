import { v } from "convex/values";
import { internalMutation, query } from "./_generated/server";
import { teamError } from "./teamModel";

// Orchestrator models (docs/threads-runtime-design.md, "Runtime choice"): the
// orchestrator LLM is served by OpenRouter. `orchestrators.modelId` holds an
// OpenRouter slug from this catalog; rows written before the catalog hold
// legacy ids ("claude-opus-5-5"), which `toOpenRouterSlug` maps.

export const DEFAULT_ORCHESTRATOR_MODEL = "z-ai/glm-5.3";

export interface OrchestratorModel {
  id: string;
  label: string;
  provider: string;
}

export const ORCHESTRATOR_MODELS: readonly OrchestratorModel[] = [
  { id: DEFAULT_ORCHESTRATOR_MODEL, label: "GLM 5.3", provider: "Z.ai" },
  { id: "z-ai/glm-5.3-flash", label: "GLM 5.3 Flash", provider: "Z.ai" },
  {
    id: "anthropic/claude-opus-5.5",
    label: "Claude Opus 5.5",
    provider: "Anthropic",
  },
  {
    id: "anthropic/claude-sonnet-5.5",
    label: "Claude Sonnet 5.5",
    provider: "Anthropic",
  },
  {
    id: "anthropic/claude-haiku-5.5",
    label: "Claude Haiku 5.5",
    provider: "Anthropic",
  },
  {
    id: "anthropic/claude-fable-5.2",
    label: "Claude Fable 5.2",
    provider: "Anthropic",
  },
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

export const isCatalogModel = (modelId: string) => CATALOG_IDS.has(modelId);

/** Catalog slugs and legacy ids are both accepted on writes. */
export const isKnownOrchestratorModel = (modelId: string) =>
  CATALOG_IDS.has(modelId) || modelId in LEGACY_MODEL_IDS;

/** The OpenRouter slug for a stored model id (unknown -> the default). */
export const toOpenRouterSlug = (modelId: string | undefined): string => {
  const id = modelId?.trim() ?? "";
  if (CATALOG_IDS.has(id)) {
    return id;
  }
  return LEGACY_MODEL_IDS[id] ?? DEFAULT_ORCHESTRATOR_MODEL;
};

/**
 * Whether a model takes an OpenRouter reasoning effort. GLM reasons by
 * default (effort low unless a thread picks another); Claude models keep
 * reasoning off, since an effort would turn extended thinking on, which
 * clashes with the turn's temperature (orchestratorHistory.ts).
 */
export const supportsReasoningEffort = (modelId: string | undefined) =>
  toOpenRouterSlug(modelId).startsWith("z-ai/");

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

/** The models an orchestrator can run on (static catalog, default first). */
export const list = query({
  args: {},
  returns: v.array(modelValidator),
  handler: () =>
    Promise.resolve(
      ORCHESTRATOR_MODELS.map((model) => ({
        ...model,
        isDefault: model.id === DEFAULT_ORCHESTRATOR_MODEL,
        supportsEffort: supportsReasoningEffort(model.id),
      }))
    ),
});

const MAX_ORCHESTRATORS_PER_RESET = 100;

/**
 * One-off: moves every orchestrator of a workspace to the default model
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
    let changed = 0;
    for (const row of rows) {
      if (row.modelId === DEFAULT_ORCHESTRATOR_MODEL) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: a handful of rows.
      await ctx.db.patch("orchestrators", row._id, {
        modelId: DEFAULT_ORCHESTRATOR_MODEL,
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
  modelId: string | undefined
): "required" | "auto" =>
  toOpenRouterSlug(modelId).startsWith("z-ai/") ? "required" : "auto";
