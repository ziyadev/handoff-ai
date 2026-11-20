import {
  asBoolean,
  createLocalStore,
  useLocalStore,
} from "#/lib/local-store.ts";

// Per-device Home state (DESIGN.md 12): the composer's last project / agent and
// whether "Get started" was skipped. Device-local until threads have a backend.

export interface HomePreferences {
  gettingStartedDismissed: boolean;
  lastAgentId: string;
  lastProjectId: string;
}

const defaults: HomePreferences = {
  gettingStartedDismissed: false,
  lastAgentId: "",
  lastProjectId: "",
};

const asString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const validate = (raw: unknown): Partial<HomePreferences> => {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const value = raw as Record<string, unknown>;
  const result: Partial<HomePreferences> = {};
  const dismissed = asBoolean(value.gettingStartedDismissed);
  const agent = asString(value.lastAgentId);
  const project = asString(value.lastProjectId);
  if (dismissed !== undefined) {
    result.gettingStartedDismissed = dismissed;
  }
  if (agent !== undefined) {
    result.lastAgentId = agent;
  }
  if (project !== undefined) {
    result.lastProjectId = project;
  }
  return result;
};

const homeStore = createLocalStore("handoff:home", defaults, validate);

export const useHomePreferences = () => useLocalStore(homeStore, defaults);
