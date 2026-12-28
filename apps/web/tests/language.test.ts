import { expect, test } from "bun:test";
import { formatDateValue, formatTimeValue } from "../src/lib/format-date.ts";
import {
  baseLanguage,
  isRtlLanguage,
  languageLabel,
} from "../src/lib/language.ts";

const OCT_1_2PM = new Date(2026, 9, 1, 14, 30).getTime();

test("right-to-left languages, by their main subtag", () => {
  expect(isRtlLanguage("ar")).toBe(true);
  expect(isRtlLanguage("he-IL")).toBe(true);
  expect(isRtlLanguage("fa")).toBe(true);
  expect(isRtlLanguage("en-US")).toBe(false);
  expect(baseLanguage("pt-BR")).toBe("pt");
});

test("each language is named in its own words", () => {
  expect(languageLabel("es")).toBe("Español");
  expect(languageLabel("ar")).toBe("العربية");
  expect(languageLabel("not a tag")).toBe("not a tag");
});

test("English keeps the picked style; other languages get their own words", () => {
  const english = { dateFormat: "MMM d", timeFormat: "12" } as const;
  expect(formatDateValue(OCT_1_2PM, {}, english)).toBe("Oct 1");
  expect(formatTimeValue(OCT_1_2PM, { ...english, language: "en-GB" })).toBe(
    "2:30 PM"
  );
  const spanish = { ...english, language: "es" };
  expect(formatDateValue(OCT_1_2PM, {}, spanish)).toBe("1 oct");
  expect(formatTimeValue(OCT_1_2PM, { ...spanish, timeFormat: "24" })).toBe(
    "14:30"
  );
  // A numeric style stays as picked, whatever the language.
  expect(
    formatDateValue(OCT_1_2PM, {}, { ...spanish, dateFormat: "yyyy-MM-dd" })
  ).toBe("2026-10-01");
});
