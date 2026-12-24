import { expect, test } from "bun:test";
import { nextZoom } from "../src/lib/desktop-shell.ts";

test("zoom steps in and out like a browser", () => {
  expect(nextZoom(1, 1)).toBe(1.1);
  expect(nextZoom(1, -1)).toBe(0.9);
  expect(nextZoom(1.1, -1)).toBe(1);
});

test("zoom stops at the ends of the range", () => {
  expect(nextZoom(2, 1)).toBe(2);
  expect(nextZoom(0.67, -1)).toBe(0.67);
});

test("an off-step level moves to the nearest step", () => {
  expect(nextZoom(1.05, 1)).toBe(1.1);
  expect(nextZoom(1.05, -1)).toBe(1);
});
