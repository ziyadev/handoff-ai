import { v } from "convex/values";

// Cloudflare Container sizes a worker session can run on, picked per agent
// role (`agentRoles.containerSize`). Pure module (no server imports): the
// web app imports it for the role editor. `lite` is left out on purpose: it
// is too small to run the harness CLIs. The runtime keeps the same list in
// packages/runtime/src/container-sizes.ts (a test checks they match).

export const CONTAINER_SIZES = [
  "basic",
  "standard-1",
  "standard-2",
  "standard-3",
  "standard-4",
] as const;

export type ContainerSize = (typeof CONTAINER_SIZES)[number];

export const DEFAULT_CONTAINER_SIZE: ContainerSize = "basic";

export interface ContainerSizeSpec {
  disk: string;
  hint: string;
  label: string;
  memory: string;
  vcpu: string;
}

export const CONTAINER_SIZE_SPECS: Record<ContainerSize, ContainerSizeSpec> = {
  basic: {
    label: "Basic",
    vcpu: "1/4 vCPU",
    memory: "1 GB",
    disk: "4 GB",
    hint: "Reading and research",
  },
  "standard-1": {
    label: "Standard 1",
    vcpu: "1/2 vCPU",
    memory: "4 GB",
    disk: "8 GB",
    hint: "Everyday coding",
  },
  "standard-2": {
    label: "Standard 2",
    vcpu: "1 vCPU",
    memory: "6 GB",
    disk: "12 GB",
    hint: "Builds and tests",
  },
  "standard-3": {
    label: "Standard 3",
    vcpu: "2 vCPU",
    memory: "8 GB",
    disk: "16 GB",
    hint: "Heavy test suites, QA",
  },
  "standard-4": {
    label: "Standard 4",
    vcpu: "4 vCPU",
    memory: "12 GB",
    disk: "20 GB",
    hint: "Large monorepos",
  },
};

export const containerSizeValidator = v.union(
  v.literal("basic"),
  v.literal("standard-1"),
  v.literal("standard-2"),
  v.literal("standard-3"),
  v.literal("standard-4")
);

export const isContainerSize = (value: unknown): value is ContainerSize =>
  (CONTAINER_SIZES as readonly unknown[]).includes(value);

/** A role's size; absent or unknown = `DEFAULT_CONTAINER_SIZE`. */
export const resolveContainerSize = (value: unknown): ContainerSize =>
  isContainerSize(value) ? value : DEFAULT_CONTAINER_SIZE;

/** The bigger of two sizes (the list is ordered smallest first). */
export const largerContainerSize = (
  a: ContainerSize,
  b: ContainerSize
): ContainerSize =>
  CONTAINER_SIZES.indexOf(a) >= CONTAINER_SIZES.indexOf(b) ? a : b;
