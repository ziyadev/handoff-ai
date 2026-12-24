import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { MemoryKind } from "@handoff/backend/convex/memoryModel";
import {
  MEMORY_NOTE_MAX,
  MEMORY_TITLE_MAX,
  MEMORY_WHEN_MAX,
  SKILL_STEPS_MAX,
} from "@handoff/backend/convex/memoryModel";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { OrchestratorId } from "#/lib/team-types.ts";

// An orchestrator's memory and skills (api.orchestratorMemory.*): the facts,
// lessons and skills it keeps (shared + its own), the reflections that wrote
// some of them, and the member edits (agent:manage, audited on the server).

export type { MemoryKind } from "@handoff/backend/convex/memoryModel";
export type MemoryEntry = FunctionReturnType<
  typeof api.orchestratorMemory.list
>[number];
export type MemoryId = Id<"orchestratorMemories">;
export type Reflection = FunctionReturnType<
  typeof api.orchestratorMemory.reflections
>[number];

export const MEMORY_LIMITS = {
  title: MEMORY_TITLE_MAX,
  note: MEMORY_NOTE_MAX,
  steps: SKILL_STEPS_MAX,
  whenToUse: MEMORY_WHEN_MAX,
} as const;

export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  fact: "Fact",
  lesson: "Lesson",
  skill: "Skill",
};

export const MEMORY_KIND_PLURALS: Record<MemoryKind, string> = {
  fact: "Facts",
  lesson: "Lessons",
  skill: "Skills",
};

export interface MemoryFilter {
  archived?: boolean;
  kind?: MemoryKind;
  search?: string;
}

export const memoryListQuery = (
  orchestratorId: OrchestratorId,
  filter: MemoryFilter
) =>
  convexQuery(api.orchestratorMemory.list, {
    orchestratorId,
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(filter.search?.trim() ? { search: filter.search.trim() } : {}),
    ...(filter.archived ? { archived: true } : {}),
  });

export const reflectionsQuery = (orchestratorId: OrchestratorId) =>
  convexQuery(api.orchestratorMemory.reflections, { orchestratorId });

export const useCreateMemory = () => useMutation(api.orchestratorMemory.create);
export const useUpdateMemory = () => useMutation(api.orchestratorMemory.update);
export const useSetMemoryPinned = () =>
  useMutation(api.orchestratorMemory.setPinned);
export const useArchiveMemory = () =>
  useMutation(api.orchestratorMemory.archive);
export const useRestoreMemory = () =>
  useMutation(api.orchestratorMemory.restore);
export const useImproveNow = () =>
  useMutation(api.orchestratorMemory.improveNow);
