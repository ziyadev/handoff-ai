import type { LiveHarnessId } from "./harnessProtocol";
import { isLiveHarnessId } from "./harnessProtocol";

// Worker models per harness. Roles store catalog ids (`claude-sonnet-5-5`);
// each harness CLI accepts its own names, so a run maps the catalog id to the
// CLI's `--model` value here. `default` (or any id the harness can't map)
// runs without `--model`: the harness picks its default model, and the run
// never crashes on a bad id. Pure module: the web app imports it for the
// role editor's model picker. Sources (checked in the harness image
// packages/runtime/container/Dockerfile):
// - Claude Code 2.1.329: `claude --help` ("an alias ... or a model's full
//   name"); the full names below are the ones the CLI bundle knows.
// - GitHub Copilot CLI 1.0.114: the `model` list in `copilot help config`
//   (dotted versions, e.g. `claude-sonnet-5.5`).
// - Cursor CLI 2026.11.19: `cursor-agent --list-models` needs a login, so the
//   ids are the ones Cursor itself printed when it rejected `gpt-6.2-sol`.
// - Antigravity CLI (`agy`, desktop only): the model slugs of
//   antigravity.google/docs/models (`agy models` lists the plan's).
// - Gemini CLI 0.74.1 (desktop only): the model names in its bundle
//   (`gemini-3.1-pro-preview`, `gemini-3.8-flash`, ...).

export const HARNESS_DEFAULT_MODEL = "default";

export interface HarnessModel {
  /** Value passed as `--model`; undefined = no flag (harness default). */
  cli?: string;
  /** Catalog id stored on roles and sessions. */
  id: string;
  name: string;
  /** models.dev provider id (web `<ProviderIcon provider=... />`). */
  provider: string;
}

const model = (
  provider: string,
  id: string,
  name: string,
  cli: string = id
): HarnessModel => ({ provider, id, name, cli });

const harnessDefault = (provider: string): HarnessModel => ({
  provider,
  id: HARNESS_DEFAULT_MODEL,
  name: "Default model",
});

export const HARNESS_MODELS: Record<LiveHarnessId, readonly HarnessModel[]> = {
  "claude-code": [
    model("anthropic", "claude-opus-5-5", "Claude Opus 5.5"),
    model("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5"),
    model("anthropic", "claude-haiku-5-5", "Claude Haiku 5.5"),
    model("anthropic", "claude-fable-5-2", "Claude Fable 5.2"),
    harnessDefault("anthropic"),
  ],
  "github-copilot": [
    model("anthropic", "claude-opus-5-5", "Claude Opus 5.5", "claude-opus-5.5"),
    model(
      "anthropic",
      "claude-sonnet-5-5",
      "Claude Sonnet 5.5",
      "claude-sonnet-5.5"
    ),
    model(
      "anthropic",
      "claude-haiku-5-5",
      "Claude Haiku 5.5",
      "claude-haiku-5.5"
    ),
    model(
      "anthropic",
      "claude-fable-5-2",
      "Claude Fable 5.2",
      "claude-fable-5.2"
    ),
    model("openai", "gpt-6.2-sol", "GPT-6.2 Sol"),
    model("openai", "gpt-6.2-astra", "GPT-6.2 Astra"),
    model("openai", "gpt-6.1-terra", "GPT-6.1 Terra"),
    model("openai", "gpt-5.3-codex", "GPT-5.3 Codex"),
    model("google", "gemini-4-carbon", "Gemini 4 Carbon"),
    model("google", "gemini-3.8-flash", "Gemini 3.8 Flash"),
    model("xai", "grok-4.7", "Grok 4.7"),
    harnessDefault("github-copilot"),
  ],
  // Codex CLI 0.171.0 (desktop app only): `--model` takes the OpenAI
  // model name; the ChatGPT plan decides which ones the login may use.
  codex: [
    model("openai", "gpt-6.2-sol", "GPT-6.2 Sol"),
    model("openai", "gpt-6.2-astra", "GPT-6.2 Astra"),
    model("openai", "gpt-5.3-codex", "GPT-5.3 Codex"),
    harnessDefault("openai"),
  ],
  // Google AI Pro / Ultra: Antigravity CLI.
  antigravity: [
    model("google", "gemini-4-neon", "Gemini Neon"),
    model("google", "gemini-4-hydrogen", "Gemini Hydrogen"),
    model("google", "gemini-helium", "Gemini Helium"),
    model("google", "gemini-pro-orchestrator", "Gemini Pro Orchestrator"),
    harnessDefault("google"),
  ],
  // Gemini Code Assist / API key: Gemini CLI.
  "gemini-cli": [
    model("google", "gemini-3.1-pro-preview", "Gemini 3.1 Pro"),
    model("google", "gemini-3.8-flash", "Gemini 3.8 Flash"),
    model("google", "gemini-3.5-flash", "Gemini 3.5 Flash"),
    model("google", "gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite"),
    model("google", "gemini-2.5-pro", "Gemini 2.5 Pro"),
    harnessDefault("google"),
  ],
  cursor: [
    model("anthropic", "claude-opus-4-7-high", "Claude Opus 4.7 High"),
    model("anthropic", "claude-opus-4-7-xhigh", "Claude Opus 4.7 Extra High"),
    model(
      "anthropic",
      "claude-opus-4-7-thinking-high",
      "Claude Opus 4.7 Thinking High"
    ),
    harnessDefault("cursor"),
  ],
};

const HARNESS_LABELS: Record<string, string> = {
  "claude-code": "Claude Agent",
  "github-copilot": "GitHub Copilot",
  cursor: "Cursor",
  codex: "Codex",
  antigravity: "Google Antigravity",
  "gemini-cli": "Gemini CLI",
};

/** Display name of a harness id (`cursor` -> "Cursor"). */
export const harnessLabel = (harnessId: string): string =>
  HARNESS_LABELS[harnessId] ?? harnessId;

/** The harness's model list (empty for harnesses that can't run). */
export const harnessModels = (harnessId: string): readonly HarnessModel[] =>
  isLiveHarnessId(harnessId) ? HARNESS_MODELS[harnessId] : [];

const findModel = (harnessId: string, modelId: string) =>
  harnessModels(harnessId).find((entry) => entry.id === modelId);

/** Whether a role may pair this harness with this model. */
export const isHarnessModel = (harnessId: string, modelId: string): boolean =>
  findModel(harnessId, modelId) !== undefined;

/** The model a run records: `modelId` when the harness has it, else `default`. */
export const runModelId = (harnessId: string, modelId: string): string =>
  isHarnessModel(harnessId, modelId) ? modelId : HARNESS_DEFAULT_MODEL;

/** `--model` value for a run, or undefined to let the harness choose. */
export const cliModelFor = (
  harnessId: string,
  modelId: string
): string | undefined => findModel(harnessId, modelId)?.cli;

/** Display name of a model on a harness ("Claude Sonnet 5.5", "Default model"). */
export const harnessModelLabel = (harnessId: string, modelId: string): string =>
  findModel(harnessId, modelId)?.name ?? modelId;

/** "Claude Agent (Claude Sonnet 5.5)". */
export const runLabel = (harnessId: string, modelId: string): string =>
  `${harnessLabel(harnessId)} (${harnessModelLabel(harnessId, modelId)})`;

// ---- Run errors ----------------------------------------------------------------------

const EXIT_CODE = /^The CLI exited with code (?<code>-?\d+)/u;
const UNKNOWN_MODEL =
  /cannot use (?:this )?model|unknown model|invalid model|unsupported model|model (?:is )?not (?:found|available|supported)|not a valid model|available models|model .* does not exist|no such model/iu;
/** Several model-looking ids in a comma list: the CLI printed its model list. */
const MODEL_LIST =
  /[a-z][a-z0-9.]*(?:-[a-z0-9.]+){2,}(?:,\s*[a-z][a-z0-9.]*(?:-[a-z0-9.]+){1,}){4,}/u;
const AUTH =
  /\b401\b|unauthori[sz]ed|authentication (?:required|failed)|not (?:logged|signed) in|invalid (?:api[ _-]?key|token|credentials)|(?:token|credentials?) (?:has |have )?expired|please (?:log ?in|login|sign in)|run '?agent login|forbidden|\b403\b/iu;
const RATE_LIMIT =
  /rate[ -]?limit|\b429\b|too many requests|quota|usage limit|out of credits|insufficient credits|overloaded/iu;
const SUMMARY_MAX = 160;
const SENTENCE_END = /(?<=[.!?])\s/u;

const firstSentence = (text: string): string => {
  const flat = text.replace(/\s+/gu, " ").trim();
  const [first = flat] = flat.split(SENTENCE_END);
  return first.length <= SUMMARY_MAX
    ? first
    : `${first.slice(0, SUMMARY_MAX - 1)}…`;
};

/**
 * One short sentence for the thread and the agents panel from a run's raw
 * error (the full text stays on the session): unknown model, login, rate
 * limit, else "The Cursor CLI exited with code 1", else the error's first
 * sentence. `model` is the `--model` value the run used, if any.
 */
export const summarizeRunError = (
  raw: string,
  run: { harnessId: string; model?: string }
): string => {
  const harness = harnessLabel(run.harnessId);
  const exit = EXIT_CODE.exec(raw.trim());
  const detail = exit ? raw.slice(exit[0].length) : raw;
  if (run.model && (UNKNOWN_MODEL.test(detail) || MODEL_LIST.test(detail))) {
    return `${harness} rejected the model ${run.model}`;
  }
  if (exit && AUTH.test(detail)) {
    return `${harness} rejected the connected login; reconnect it in Settings > Harnesses`;
  }
  if (exit && RATE_LIMIT.test(detail)) {
    return `${harness} hit a rate or usage limit`;
  }
  if (exit) {
    return `The ${harness} CLI exited with code ${exit.groups?.code ?? "?"}`;
  }
  return firstSentence(raw) || `The ${harness} run failed`;
};

/**
 * Why a run is blocked by its harness connection. Only the runtime decides
 * this (its `failed` callback's `errorCode`, runProtocol.ts): the backend
 * never reads it from error text, which git / gh / transient rate limits
 * would misfire on.
 */
export type RunErrorClass =
  | { code: "needs_reconnect" }
  | { code: "usage_limit"; resetsAt?: number };

/** The `--model` a run used: its CLI name, or the stored id for old rows. */
export const runCliModel = (run: {
  harnessId: string;
  modelId: string;
}): string | undefined =>
  cliModelFor(run.harnessId, run.modelId) ??
  (run.modelId === HARNESS_DEFAULT_MODEL ? undefined : run.modelId);

/** `summarizeRunError` for a stored session (harness, model, raw error). */
export const runErrorSummary = (run: {
  error: string;
  harnessId: string;
  modelId: string;
}): string =>
  summarizeRunError(run.error, {
    harnessId: run.harnessId,
    model: runCliModel(run),
  });
