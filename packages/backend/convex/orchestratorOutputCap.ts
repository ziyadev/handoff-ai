import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import { GITHUB_COPILOT_MODELS } from "@earendil-works/pi-ai/providers/github-copilot.models";
import { OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import { OPENAI_CODEX_MODELS } from "@earendil-works/pi-ai/providers/openai-codex.models";
import { OPENROUTER_MODELS } from "@earendil-works/pi-ai/providers/openrouter.models";

// How much one orchestrator step may write (text + reasoning + tool-call
// JSON), from the model in use. pi-ai's model registry (the same one the
// desktop LLM gateway serves from) records each model's own max output; the
// step cap is that, kept between a floor and a ceiling. A model the registry
// doesn't know keeps the floor, the old fixed cap, so a provider that rejects
// an oversized max_tokens never breaks. The gateway clamps to the served
// model's max again and adds thinking room (runtime llm-gateway.ts outputCap).

/** The old fixed cap: still the floor, and an unknown model's cap. */
export const MIN_STEP_OUTPUT_TOKENS = 4096;

/**
 * The most one step may write: enough for a custom app of ~100 KB of JSON in
 * one create_app call, without letting one runaway step take minutes.
 */
export const MAX_STEP_OUTPUT_TOKENS = 32_768;

interface CatalogModel {
  readonly contextWindow: number;
  readonly maxTokens: number;
}

type Catalog = Readonly<Record<string, CatalogModel | undefined>>;

/** The gateway's providers (pi-ai ids) whose catalogs pi-ai ships. */
const GATEWAY_CATALOGS: Readonly<Record<string, Catalog>> = {
  anthropic: ANTHROPIC_MODELS,
  "github-copilot": GITHUB_COPILOT_MODELS,
  openai: OPENAI_MODELS,
  "openai-codex": OPENAI_CODEX_MODELS,
};

const OPENROUTER_CATALOG: Catalog = OPENROUTER_MODELS;

const DOT = /\./gu;

const positive = (value: number | undefined): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;

/**
 * The model's entry in pi-ai's registry, or undefined when it doesn't know
 * the model. On OpenRouter the slug is the registry id; on the gateway it is
 * "<provider>/<model id>", and an OpenRouter-style Claude version
 * ("claude-opus-5.5") is looked up dashed too, as the gateway does.
 */
const catalogModel = (
  slug: string,
  gateway: boolean
): CatalogModel | undefined => {
  if (!gateway) {
    return OPENROUTER_CATALOG[slug];
  }
  const cut = slug.indexOf("/");
  const catalog = cut > 0 ? GATEWAY_CATALOGS[slug.slice(0, cut)] : undefined;
  if (!catalog) {
    return;
  }
  const id = slug.slice(cut + 1);
  return catalog[id] ?? catalog[id.replace(DOT, "-")];
};

/** The model's own max output tokens from pi-ai's registry, if it knows it. */
export const modelMaxOutputTokens = (
  slug: string,
  gateway: boolean
): number | undefined => positive(catalogModel(slug, gateway)?.maxTokens);

/**
 * The model's context window (tokens) from pi-ai's registry, if it knows
 * it: what the history budget is worked out from (contextCompaction.ts).
 */
export const modelContextWindow = (
  slug: string,
  gateway: boolean
): number | undefined => positive(catalogModel(slug, gateway)?.contextWindow);

/** A step's cap for a model whose max output is `modelMax` (unknown: floor). */
export const stepOutputCap = (modelMax: number | undefined): number => {
  if (modelMax === undefined) {
    return MIN_STEP_OUTPUT_TOKENS;
  }
  return Math.min(
    MAX_STEP_OUTPUT_TOKENS,
    Math.max(MIN_STEP_OUTPUT_TOKENS, Math.floor(modelMax))
  );
};

/** `maxOutputTokens` for each orchestrator step on this model. */
export const orchestratorMaxOutputTokens = (
  slug: string,
  gateway: boolean
): number => stepOutputCap(modelMaxOutputTokens(slug, gateway));
