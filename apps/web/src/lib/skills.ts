import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type {
  SkillCategoryId,
  SkillTarget,
} from "@handoff/backend/convex/skillModel";
import { useQuery } from "@tanstack/react-query";
import { useConvex } from "convex/react";
import { ConvexError } from "convex/values";
import { useEffect, useState } from "react";

// The Skills marketplace (packages/backend/convex/skills.ts): the skills.sh
// catalog through the backend (cached there), the workspace's installed
// skills (reactive), and small helpers the pages share. Installing needs
// `agent:manage` (useCanManageTeam).

export type {
  CatalogSkill,
  SkillCategoryId,
} from "@handoff/backend/convex/skillModel";

/** Installed skills with the roles/orchestrators that have each one. */
export const installedSkillsQuery = convexQuery(api.skills.installed, {});

export type InstalledSkill =
  (typeof api.skills.installed)["_returnType"][number];
export type SkillTargetRef = InstalledSkill["targets"][number];

const CATALOG_STALE_MS = 5 * 60_000;
/** Card descriptions change rarely (the backend caches them a day too). */
const DESCRIPTION_STALE_MS = 24 * 60 * 60_000;
const SEARCH_DEBOUNCE_MS = 250;
export const MIN_SEARCH_LENGTH = 2;

const THOUSAND = 1000;
const MILLION = 1_000_000;

/** `1.3M`, `52.4K`, `812`. */
export const formatInstalls = (count: number): string => {
  if (count >= MILLION) {
    return `${trimZero((count / MILLION).toFixed(1))}M`;
  }
  if (count >= THOUSAND) {
    return `${trimZero((count / THOUSAND).toFixed(1))}K`;
  }
  return String(Math.max(0, Math.round(count)));
};

const trimZero = (value: string): string =>
  value.endsWith(".0") ? value.slice(0, -2) : value;

/** `role:<id>` / `orchestrator:<id>`: one key per picker row. */
export const targetKey = (target: { id: string; kind: string }): string =>
  `${target.kind}:${target.id}`;

/** The skills installed on one role or orchestrator, by name. */
export const skillsOn = (
  installed: readonly InstalledSkill[],
  target: { id: string; kind: "orchestrator" | "role" }
): { installId: SkillTargetRef["installId"]; skill: InstalledSkill }[] =>
  installed.flatMap((skill) => {
    const match = skill.targets.find(
      (item) => item.kind === target.kind && item.id === target.id
    );
    return match ? [{ installId: match.installId, skill }] : [];
  });

/** What the picker sends: the checked keys back as targets. */
export const targetsFromKeys = (keys: ReadonlySet<string>): SkillTarget[] =>
  [...keys].sort().flatMap((key): SkillTarget[] => {
    const [kind, id] = key.split(":");
    if (!id) {
      return [];
    }
    if (kind === "role") {
      return [{ kind: "role", id: id as Id<"agentRoles"> }];
    }
    if (kind === "orchestrator") {
      return [{ kind: "orchestrator", id: id as Id<"orchestrators"> }];
    }
    return [];
  });

/** A short summary of a picker save, e.g. "Added to Fixer and 1 more". */
export const savedSummary = (
  added: readonly string[],
  removedCount: number
): string => {
  if (added.length === 0 && removedCount === 0) {
    return "No changes";
  }
  const parts: string[] = [];
  if (added.length === 1) {
    parts.push(`Added to ${added[0]}`);
  } else if (added.length > 1) {
    parts.push(`Added to ${added[0]} and ${added.length - 1} more`);
  }
  if (removedCount > 0) {
    parts.push(`removed from ${removedCount}`);
  }
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The backend's message, or `fallback`. */
export const skillErrorMessage = (error: unknown, fallback: string): string => {
  if (!(error instanceof ConvexError)) {
    return fallback;
  }
  if (typeof error.data === "string") {
    return error.data;
  }
  const message = (error.data as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : fallback;
};

const errorCode = (error: unknown): unknown =>
  error instanceof ConvexError
    ? (error.data as { code?: unknown } | null)?.code
    : undefined;

/** skills.sh couldn't be reached: no network on this computer. */
export const isOfflineError = (error: unknown): boolean =>
  errorCode(error) === "offline";

/**
 * The title of a skills.sh failure: offline only when the network is gone;
 * skills.sh's own outage says so; anything else is `fallback`.
 */
export const skillErrorTitle = (error: unknown, fallback: string): string => {
  const code = errorCode(error);
  if (code === "offline") {
    return "You're offline";
  }
  if (code === "unavailable") {
    return "skills.sh isn't answering";
  }
  return fallback;
};

export const githubUrl = (source: string): string =>
  `https://github.com/${source}`;
export const skillsShUrl = (skillId: string): string =>
  `https://skills.sh/${skillId}`;

const useDebounced = <T>(value: T, ms: number): T => {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
};

/**
 * The catalog to show: a search when `search` has 2+ characters, else the
 * category's list. Cached for a few minutes in the page too.
 */
export const useSkillCatalog = (category: SkillCategoryId, search: string) => {
  const convex = useConvex();
  const text = useDebounced(search.trim(), SEARCH_DEBOUNCE_MS);
  const searching = text.length >= MIN_SEARCH_LENGTH;
  return useQuery({
    queryKey: searching
      ? ["skills", "search", text.toLowerCase()]
      : ["skills", "browse", category],
    queryFn: () =>
      searching
        ? convex.action(api.skills.search, { query: text })
        : convex.action(api.skills.browse, { category }),
    staleTime: CATALOG_STALE_MS,
    retry: 1,
  });
};

/**
 * Descriptions for a page of cards, read from each SKILL.md by the backend
 * (search results have none). `undefined` per id while loading; a skill
 * skills.sh couldn't send maps to "".
 */
export const useSkillDescriptions = (skillIds: readonly string[]) => {
  const convex = useConvex();
  const ids = [...new Set(skillIds)].sort();
  const { data, isPending } = useQuery({
    queryKey: ["skills", "describe", ids.join(",")],
    queryFn: async () => {
      const described = await convex.action(api.skills.describe, {
        skillIds: ids,
      });
      return new Map(described.map((item) => [item.skillId, item.description]));
    },
    enabled: ids.length > 0,
    staleTime: DESCRIPTION_STALE_MS,
    gcTime: DESCRIPTION_STALE_MS,
    retry: 1,
  });
  return (skillId: string): string | undefined => {
    if (data) {
      return data.get(skillId) ?? "";
    }
    return isPending ? undefined : "";
  };
};

/** SKILL.md and the file list (installed copy first, else skills.sh). */
export const useSkillPreview = (skillId: string | undefined) => {
  const convex = useConvex();
  return useQuery({
    queryKey: ["skills", "preview", skillId],
    queryFn: () =>
      convex.action(api.skills.preview, { skillId: skillId ?? "" }),
    enabled: Boolean(skillId),
    staleTime: CATALOG_STALE_MS,
    retry: 1,
  });
};
