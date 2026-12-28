import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type {
  DATE_FORMATS,
  HOME_VIEWS,
  THREAD_OPEN_MODES,
  TIME_FORMATS,
  WEEK_STARTS,
} from "@handoff/backend/convex/preferenceFields";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";

// Personal preferences (DESIGN.md 10.4 Preferences), stored per user in the
// Convex `userPreferences` table (api.preferences) and reactive across tabs
// and devices. Unset fields fall back to `defaultPreferences`.

export {
  DATE_FORMATS,
  HOME_VIEWS,
  THREAD_OPEN_MODES,
  TIME_FORMATS,
  WEEK_STARTS,
} from "@handoff/backend/convex/preferenceFields";

export type HomeView = (typeof HOME_VIEWS)[number];
export type ThreadOpenMode = (typeof THREAD_OPEN_MODES)[number];
export type WeekStart = (typeof WEEK_STARTS)[number];
export type DateFormat = (typeof DATE_FORMATS)[number];
export type TimeFormat = (typeof TIME_FORMATS)[number];

export interface Preferences {
  confirmDelete: boolean;
  dateFormat: DateFormat;
  homeView: HomeView;
  notifyAgentQuestions: boolean;
  notifyAssignments: boolean;
  notifyDesktop: boolean;
  notifyDigest: boolean;
  notifyMentions: boolean;
  notifyRunFailures: boolean;
  openThreadsIn: ThreadOpenMode;
  showShortcutHints: boolean;
  timeFormat: TimeFormat;
  weekStart: WeekStart;
}

export const defaultPreferences: Preferences = {
  homeView: "/dashboard",
  openThreadsIn: "drawer",
  weekStart: "monday",
  dateFormat: "MMM d",
  timeFormat: "12",
  confirmDelete: true,
  showShortcutHints: true,
  notifyMentions: true,
  notifyAssignments: true,
  notifyAgentQuestions: true,
  notifyRunFailures: true,
  notifyDigest: false,
  notifyDesktop: true,
};

/** Stored preferences + appearance of the signed-in user (null when signed out). */
export const storedPreferencesQuery = convexQuery(api.preferences.get, {});

/**
 * Persists a partial update (preferences or appearance fields) with an
 * optimistic local update, so controls respond instantly.
 */
export const useUpdatePreferences = () => {
  const update = useMutation(api.preferences.update).withOptimisticUpdate(
    (store, { radius, font, language, ...patch }) => {
      const current = store.getQuery(api.preferences.get, {});
      if (current) {
        // `null` clears a per-theme override (see api.preferences.update),
        // or the picked language.
        const next = { ...current, ...patch };
        if (language !== undefined) {
          next.language = language ?? undefined;
        }
        if (radius !== undefined) {
          next.radius = radius ?? undefined;
        }
        if (font !== undefined) {
          next.font = font ?? undefined;
        }
        store.setQuery(api.preferences.get, {}, next);
      }
    }
  );
  return useCallback(
    async (patch: Parameters<typeof update>[0]) => {
      try {
        await update(patch);
      } catch {
        toast.error("Couldn't save your preference. Try again.");
      }
    },
    [update]
  );
};

export const usePreferences = () => {
  const { data } = useQuery(storedPreferencesQuery);
  const setPreferences = useUpdatePreferences();
  const preferences = useMemo<Preferences>(() => {
    const merged = { ...defaultPreferences };
    if (data) {
      for (const key of Object.keys(
        defaultPreferences
      ) as (keyof Preferences)[]) {
        const value = data[key];
        if (value !== undefined) {
          (merged as Record<string, unknown>)[key] = value;
        }
      }
    }
    return merged;
  }, [data]);
  return {
    preferences,
    setPreferences: setPreferences as (
      patch: Partial<Preferences>
    ) => Promise<void>,
    isLoaded: data !== undefined,
  };
};
