import { expect, test } from "bun:test";
import { languageName } from "../convex/personLanguage";
import { LANGUAGE_TAG } from "../convex/preferenceFields";

test("language tags: the computer's and the picked ones", () => {
  for (const tag of ["ar", "en-US", "pt-BR", "zh-Hant-TW", "fil"]) {
    expect(LANGUAGE_TAG.test(tag)).toBe(true);
  }
  for (const tag of ["", "arabic language", "x", "en_US", "<b>"]) {
    expect(LANGUAGE_TAG.test(tag)).toBe(false);
  }
});

test("a tag reads as its English name for the agents", () => {
  expect(languageName("ar")).toBe("Arabic");
  expect(languageName("es")).toBe("Spanish");
  expect(languageName("not a tag")).toBe("not a tag");
});
