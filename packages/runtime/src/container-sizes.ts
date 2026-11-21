/**
 * Container sizes a harness run session (`TaskRunner`) may start on, picked
 * per agent role in Convex. Mirrors `CONTAINER_SIZES` in
 * packages/backend/convex/containerSizes.ts (test/container-sizes.test.ts
 * checks they match). `lite` is left out: too small for the harness CLIs.
 * RepoPrep keeps its own, smaller list (`PREP_INSTANCES`).
 */

export const CONTAINER_SIZES = [
  "basic",
  "standard-1",
  "standard-2",
  "standard-3",
  "standard-4",
] as const;

export type ContainerSize = (typeof CONTAINER_SIZES)[number];

export const DEFAULT_CONTAINER_SIZE: ContainerSize = "basic";

export const isContainerSize = (value: unknown): value is ContainerSize =>
  (CONTAINER_SIZES as readonly unknown[]).includes(value);
