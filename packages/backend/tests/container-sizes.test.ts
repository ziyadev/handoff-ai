import { describe, expect, test } from "bun:test";
import {
  CONTAINER_SIZE_SPECS,
  CONTAINER_SIZES,
  DEFAULT_CONTAINER_SIZE,
  largerContainerSize,
  resolveContainerSize,
} from "../convex/containerSizes";
import { DEFAULT_TEAM } from "../convex/teamSeed";

describe("container sizes", () => {
  test("a role without a size runs on basic", () => {
    expect(DEFAULT_CONTAINER_SIZE).toBe("basic");
    expect(resolveContainerSize(undefined)).toBe("basic");
    expect(resolveContainerSize("lite")).toBe("basic");
    expect(resolveContainerSize("standard-3")).toBe("standard-3");
  });

  test("the bigger size wins (role vs repository sandbox)", () => {
    expect(largerContainerSize("basic", "standard-2")).toBe("standard-2");
    expect(largerContainerSize("standard-4", "standard-1")).toBe("standard-4");
    expect(largerContainerSize("standard-1", "standard-1")).toBe("standard-1");
  });

  test("every size has a spec", () => {
    expect(Object.keys(CONTAINER_SIZE_SPECS).sort()).toEqual(
      [...CONTAINER_SIZES].sort()
    );
  });

  test("seeded roles pick sizes by their work", () => {
    const sizes = Object.fromEntries(
      DEFAULT_TEAM.roles.map((role) => [role.slug, role.containerSize])
    );
    expect(sizes.investigator).toBe("basic");
    expect(sizes.fixer).toBe("standard-1");
    expect(sizes["smoke-tester"]).toBe("standard-3");
  });
});
