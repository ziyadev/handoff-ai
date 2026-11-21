// Harness -> model catalog. Names and ids verified against models.dev
// (https://models.dev/api.json). `provider` is a models.dev provider id and is
// what `<ProviderIcon provider=... />` expects.

import type { HarnessId } from "#/components/brand-icons/brand-icon.tsx";
import type { HarnessName } from "#/lib/mock-data.ts";

export interface ModelOption {
  id: string;
  name: string;
  provider: string;
}

export interface HarnessInfo {
  /** Brand icon id when it differs from `id` (`<HarnessIcon harness=... />`). */
  icon?: HarnessId;
  id: HarnessId | "github-copilot";
  models: readonly ModelOption[];
  name: HarnessName | "GitHub Copilot";
}

const m = (provider: string, id: string, name: string): ModelOption => ({
  provider,
  id,
  name,
});

const claudeModels = [
  m("anthropic", "claude-opus-5-5", "Claude Opus 5.5"),
  m("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5"),
  m("anthropic", "claude-haiku-5-5", "Claude Haiku 5.5"),
  m("anthropic", "claude-fable-5-2", "Claude Fable 5.2"),
] as const;

const openaiModels = [
  m("openai", "gpt-6.2-sol", "GPT-6.2 Sol"),
  m("openai", "gpt-6.2-astra", "GPT-6.2 Astra"),
  m("openai", "gpt-6.1-terra", "GPT-6.1 Terra"),
  m("openai", "gpt-6-luna", "GPT-6 Luna"),
  m("openai", "gpt-5.3-codex", "GPT-5.3 Codex"),
] as const;

const geminiModels = [
  m("google", "gemini-4-neon", "Gemini 4 Neon"),
  m("google", "gemini-4-hydrogen", "Gemini 4 Hydrogen"),
  m("google", "gemini-4-carbon", "Gemini 4 Carbon"),
  m("google", "gemini-4-argon", "Gemini 4 Argon"),
  m("google", "gemini-3.8-flash", "Gemini 3.8 Flash"),
] as const;

// Models GitHub Copilot CLI can run, per GitHub's supported-models reference
// (https://docs.github.com/en/copilot/reference/ai-models/supported-models).
const copilotModels = [
  claudeModels[0],
  claudeModels[1],
  claudeModels[2],
  openaiModels[0],
  openaiModels[1],
  openaiModels[2],
  m("google", "gemini-3.8-flash", "Gemini 3.8 Flash"),
] as const;

export const harnessCatalog: readonly HarnessInfo[] = [
  { id: "claude-code", name: "Claude Code", models: claudeModels },
  {
    id: "github-copilot",
    icon: "copilot",
    name: "GitHub Copilot",
    models: copilotModels,
  },
  // Parked on roles; the harness catalog and session mocks still use it.
  { id: "codex", name: "Codex", models: openaiModels },
  {
    id: "cursor",
    name: "Cursor",
    // Cursor routes to several providers; models.dev has no Cursor entry.
    models: [
      claudeModels[0],
      claudeModels[1],
      openaiModels[0],
      geminiModels[0],
      m("xai", "grok-4.7", "Grok 4.7"),
    ],
  },
  { id: "gemini-cli", name: "Gemini CLI", models: geminiModels },
  { id: "devin", name: "Devin", models: [] },
  { id: "custom", name: "Custom", models: [] },
];

const catalogById = new Map<string, HarnessInfo>(
  harnessCatalog.map((harness) => [harness.id, harness])
);

export const getHarness = (id: string): HarnessInfo | undefined =>
  catalogById.get(id);

export const getModelsForHarness = (id: string): readonly ModelOption[] =>
  catalogById.get(id)?.models ?? [];

export const getDefaultModel = (id: string): ModelOption | undefined =>
  getModelsForHarness(id)[0];

const iconOf = (harness: HarnessInfo): HarnessId =>
  harness.icon ?? (harness.id as HarnessId);

/** Brand icon id of a harness id ("github-copilot" -> "copilot"). */
export const harnessIconId = (id: string): string => {
  const harness = catalogById.get(id);
  return harness ? iconOf(harness) : id;
};

/** Maps a harness display name ("Claude Code") to its icon id. */
export const harnessIdFromName = (name: string): HarnessId => {
  const harness = harnessCatalog.find((item) => item.name === name);
  return harness ? iconOf(harness) : "custom";
};
