import { LANGUAGE_TAG } from "@handoff/backend/convex/preferenceFields";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import {
  storedPreferencesQuery,
  useUpdatePreferences,
} from "#/lib/preferences.ts";

// The app language (Settings > General > Language): the one the person
// picked, else their computer's. Agents write to them in it (the backend
// reads it from their preferences, personLanguage.ts), dates follow it
// (format-date.ts), and the page's `lang` says it. The UI's own words stay
// English for now; text people and agents write reads in its own direction
// (dir="auto"), so Arabic or Hebrew lines read right to left.

const FALLBACK = "en";
/** What follows the language in a POSIX locale: ".UTF-8", "@euro". */
const POSIX_SUFFIX = /[.@]/u;

/** Right-to-left scripts, by primary language subtag. */
const RTL_LANGUAGES = new Set([
  "ar",
  "dv",
  "fa",
  "he",
  "ku",
  "ps",
  "sd",
  "ug",
  "ur",
  "yi",
]);

/** The languages offered in Settings (any computer language works too). */
export const LANGUAGE_CHOICES: readonly string[] = [
  "ar",
  "de",
  "en",
  "es",
  "fa",
  "fr",
  "he",
  "hi",
  "id",
  "it",
  "ja",
  "ko",
  "nl",
  "pl",
  "pt",
  "ru",
  "sv",
  "tr",
  "uk",
  "ur",
  "vi",
  "zh",
];

/** The primary subtag: "pt-BR" → "pt". */
export const baseLanguage = (tag: string): string =>
  (tag.split("-")[0] ?? tag).toLowerCase();

/** Whether a language is written right to left. */
export const isRtlLanguage = (tag: string): boolean =>
  RTL_LANGUAGES.has(baseLanguage(tag));

/**
 * A language tag the backend takes ("en-US"), from what a webview reports.
 * WebKitGTK passes the POSIX locale through: "en_US.UTF-8" is en-US, and
 * the "C" or "POSIX" locale (a bare system, a CI machine) names no
 * language at all, so it is the fallback, never sent as "c".
 */
export const toLanguageTag = (reported: string | undefined): string => {
  const name =
    (reported ?? "").split(POSIX_SUFFIX)[0]?.replaceAll("_", "-") ?? "";
  try {
    const [tag] = Intl.getCanonicalLocales(name);
    return tag && LANGUAGE_TAG.test(tag) ? tag : FALLBACK;
  } catch {
    // Not a language tag at all ("c", "posix", "").
    return FALLBACK;
  }
};

/** The computer's language (the browser's first one). */
export const systemLanguage = (): string =>
  toLanguageTag(
    typeof navigator === "undefined" ? undefined : navigator.language
  );

/** The language the app is in: the picked one, else the computer's. */
export const effectiveLanguage = (picked: string | undefined): string =>
  picked ?? systemLanguage();

/** A language in its own words ("العربية", "Español"); the tag if unknown. */
export const languageLabel = (tag: string): string => {
  try {
    const name = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
    return name
      ? `${name.charAt(0).toLocaleUpperCase(tag)}${name.slice(1)}`
      : tag;
  } catch {
    return tag;
  }
};

/** The language the signed-in person picked; undefined = the computer's. */
export const usePickedLanguage = (): string | undefined => {
  const { data } = useQuery(storedPreferencesQuery);
  return data?.language;
};

/**
 * Mount once in the shell: tells the backend the computer's language (so
 * agents know it before anyone picks one) and marks the page's `lang`.
 */
export const useLanguageSync = (): string => {
  const { data } = useQuery(storedPreferencesQuery);
  const update = useUpdatePreferences();
  const computer = systemLanguage();
  const language = effectiveLanguage(data?.language);
  // Once per value: `update` is a new function on every render, and a save
  // in flight on each render would also keep the app from ever counting
  // "nothing on its way" (pending-sends.ts).
  const sent = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (data && data.systemLanguage !== computer && sent.current !== computer) {
      sent.current = computer;
      update({ systemLanguage: computer }).catch(() => undefined);
    }
  }, [computer, data, update]);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  return language;
};
