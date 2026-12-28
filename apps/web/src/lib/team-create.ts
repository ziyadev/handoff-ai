import { useSyncExternalStore } from "react";

// Which create dialog is open: "New team" (describe it, or start from a
// starter team) or "New agent". Anything can open them (the Team hub, Home
// suggestions, onboarding's "Something else"); <TeamCreateHost> in the app
// shell renders them.

export type NewTeamTab = "describe" | "gallery";

export type TeamCreateState =
  | { kind: "closed" }
  | { description: string; kind: "team"; tab: NewTeamTab }
  | { kind: "agent"; teamSlug?: string };

const CLOSED: TeamCreateState = { kind: "closed" };

let state: TeamCreateState = CLOSED;
const listeners = new Set<() => void>();

const set = (next: TeamCreateState) => {
  state = next;
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const snapshot = () => state;
const serverSnapshot = () => CLOSED;

/**
 * Opens "New team". `description` prefills "Describe it" (e.g. onboarding's
 * "Something else"); `tab: "gallery"` starts on the starter teams.
 */
export const openNewTeam = (
  options: { description?: string; tab?: NewTeamTab } = {}
): void => {
  const description = options.description?.trim() ?? "";
  set({
    kind: "team",
    description,
    tab: options.tab ?? (description ? "describe" : "gallery"),
  });
};

/** Opens "New agent", on `teamSlug`'s team when given (else the lead's). */
export const openNewAgent = (teamSlug?: string): void => {
  set(teamSlug ? { kind: "agent", teamSlug } : { kind: "agent" });
};

export const closeTeamCreate = (): void => {
  set(CLOSED);
};

/** The open dialog, if any (for the host). */
export const useTeamCreate = (): TeamCreateState =>
  useSyncExternalStore(subscribe, snapshot, serverSnapshot);
