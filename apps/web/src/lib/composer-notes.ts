import {
  asBoolean,
  createLocalStore,
  useLocalStore,
} from "#/lib/local-store.ts";

// Per-device dismissals of the composer's one-line notes. Device-local because
// `userPreferences` has no field for it yet (docs/plans/team-launch.md 1.5
// wants it stored there).

export interface ComposerNotes {
  /** "Agents you start run on your Claude subscription." */
  runAccountDismissed: boolean;
}

const defaults: ComposerNotes = { runAccountDismissed: false };

const validate = (raw: unknown): Partial<ComposerNotes> => {
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const dismissed = asBoolean(
    (raw as Record<string, unknown>).runAccountDismissed
  );
  return dismissed === undefined ? {} : { runAccountDismissed: dismissed };
};

const notesStore = createLocalStore(
  "handoff:composer-notes",
  defaults,
  validate
);

export const useComposerNotes = () => useLocalStore(notesStore, defaults);
