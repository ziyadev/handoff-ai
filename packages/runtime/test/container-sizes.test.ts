import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CONTAINER_SIZES,
  DEFAULT_CONTAINER_SIZE,
} from "../src/container-sizes.ts";
import { parseRunStart } from "../src/run-spec.ts";

/** Reads the backend's lists as text (it imports convex/values, not a runtime dependency). */
const BACKEND_SOURCE = readFileSync(
  new URL("../../backend/convex/containerSizes.ts", import.meta.url),
  "utf8"
);
const BACKEND_SIZES = /CONTAINER_SIZES = \[(?<list>[^\]]*)\]/u;
const BACKEND_DEFAULT =
  /DEFAULT_CONTAINER_SIZE: ContainerSize = "(?<size>[^"]+)"/u;
const QUOTED = /"(?<name>[^"]+)"/gu;

const startBody = (instance: unknown): Record<string, unknown> => ({
  organizationId: "org_1",
  userId: "user_1",
  sessionId: "sess_1",
  harnessId: "claude-code",
  repo: {
    fullName: "octocat/Hello-World",
    cloneUrl: "https://github.com/octocat/Hello-World.git",
    branch: "master",
    workBranch: "handoff/hnd-1-fixer",
  },
  gitToken: "",
  prompt: "Run the QA suite",
  instance,
});

describe("container sizes", () => {
  test("match the backend's list and default", () => {
    const list = BACKEND_SOURCE.match(BACKEND_SIZES)?.groups?.list ?? "";
    expect(
      [...list.matchAll(QUOTED)].map((match) => match.groups?.name)
    ).toEqual([...CONTAINER_SIZES]);
    expect(BACKEND_SOURCE.match(BACKEND_DEFAULT)?.groups?.size).toBe(
      DEFAULT_CONTAINER_SIZE
    );
  });

  test.each(CONTAINER_SIZES)("a run start keeps %s", (size) => {
    const parsed = parseRunStart(startBody(size));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.instance).toBe(size);
    }
  });

  test("a run start without a size runs on basic", () => {
    const parsed = parseRunStart(startBody(undefined));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.instance).toBe("basic");
    }
  });

  test("a run start with an unknown size is rejected", () => {
    expect(parseRunStart(startBody("standard-9")).ok).toBe(false);
    expect(parseRunStart(startBody("lite")).ok).toBe(false);
  });
});
