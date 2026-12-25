// Harness -> model catalog. Live harnesses (Claude Code, GitHub Copilot,
// Cursor, Codex, Antigravity, Gemini CLI) come from the backend's harnessModels.ts, the ids each CLI accepts.
// The rest (mocks) use names and ids from models.dev
// (https://models.dev/api.json). `provider` is a models.dev provider id and is
// what `<ProviderIcon provider=... />` expects.

import { HARNESS_MODELS } from "@handoff/backend/convex/harnessModels";
import type { LiveHarnessId } from "@handoff/backend/convex/harnessProtocol";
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
  id: HarnessId | "github-copilot" | "antigravity";
  models: readonly ModelOption[];
  name: HarnessName | "Claude Agent" | "GitHub Copilot" | "Google Antigravity";
}

/** A live harness's runnable models (backend harnessModels.ts, one source). */
const runnable = (harnessId: LiveHarnessId): readonly ModelOption[] =>
  HARNESS_MODELS[harnessId].map(({ id, name, provider }) => ({
    id,
    name,
    provider,
  }));

// Claude Code, GitHub Copilot and Cursor list only the models their CLI in
// the harness image accepts (plus "Default model"); the role editor's
// picker shows exactly these, and the backend rejects any other pairing.
// UI copy names `claude-code` "Claude Agent", not "Claude Code"
// (docs/harness-auth-plan.md); the CLI it runs is still Claude Code.
export const harnessCatalog: readonly HarnessInfo[] = [
  { id: "claude-code", name: "Claude Agent", models: runnable("claude-code") },
  {
    id: "github-copilot",
    icon: "copilot",
    name: "GitHub Copilot",
    models: runnable("github-copilot"),
  },
  // Runs on the desktop app only (the Codex login on the user's computer).
  { id: "codex", name: "Codex", models: runnable("codex") },
  { id: "cursor", name: "Cursor", models: runnable("cursor") },
  // Desktop app only, on the Google logins on the user's computer: the
  // Antigravity CLI (Google AI Pro / Ultra) and Gemini CLI.
  {
    id: "antigravity",
    icon: "gemini-cli",
    name: "Google Antigravity",
    models: runnable("antigravity"),
  },
  { id: "gemini-cli", name: "Gemini CLI", models: runnable("gemini-cli") },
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

/** Older display names still found in stored or sample data. */
const LEGACY_NAMES: Readonly<Record<string, string>> = {
  "Claude Code": "Claude Agent",
};

/** Maps a harness display name ("Claude Agent") to its icon id. */
export const harnessIdFromName = (name: string): HarnessId => {
  const current = LEGACY_NAMES[name] ?? name;
  const harness = harnessCatalog.find((item) => item.name === current);
  return harness ? iconOf(harness) : "custom";
};
