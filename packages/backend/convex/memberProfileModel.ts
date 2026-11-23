import type { Infer } from "convex/values";
import { v } from "convex/values";
import { threadError } from "./threadModel";

// Member profiles (docs/plans/team-launch.md 2.2): what each member owns
// (areas, repositories and path globs), their skills, capacity and
// availability. One row per (organization, user); an absent row is the empty
// profile (DEFAULT_PROFILE). Validators, limits, input normalization and the
// glob matcher routing uses. Pure module: no Convex server imports, safe to
// import from schema.ts, routingModel.ts and tests.

// ---- Limits ---------------------------------------------------------------------

export const MAX_AREAS = 20;
export const MAX_SKILLS = 20;
/** Characters in one area or skill tag. */
export const TAG_MAX = 40;
export const MAX_OWNED_REPOS = 20;
export const MAX_GLOBS_PER_REPO = 20;
/** Characters in one path glob. */
export const GLOB_MAX = 120;
/** Load points (routingModel.PRIORITY_WEIGHTS) a member carries by default. */
export const DEFAULT_CAPACITY = 10;
export const MAX_CAPACITY = 100;
export const TIMEZONE_MAX = 64;

// ---- Validators -----------------------------------------------------------------

export const AVAILABILITIES = ["available", "limited", "away"] as const;
export type Availability = (typeof AVAILABILITIES)[number];
export const availabilityValidator = v.union(
  v.literal("available"),
  v.literal("limited"),
  v.literal("away")
);

/** A repository the member owns: path globs in it, or the whole repo (`paths: []`). */
export const ownershipValidator = v.object({
  repositoryId: v.id("repositories"),
  paths: v.array(v.string()),
});
export type Ownership = Infer<typeof ownershipValidator>;

/** The editable part of a profile (also the upsert argument shape). */
export const profileBodyFields = {
  /** Product or system areas, lower-case slugs (`billing`, `auth`, `ios`). */
  areas: v.array(v.string()),
  ownership: v.array(ownershipValidator),
  /** Expertise tags (`postgres`, `react`, `terraform`). */
  skills: v.array(v.string()),
  capacity: v.number(),
  /** `limited` halves capacity; `away` takes the member out of routing. */
  availability: availabilityValidator,
  /** Out of office until (ms); treated as `away` before it. */
  awayUntil: v.optional(v.number()),
  /** IANA zone, shown to the orchestrator; not used in ranking. */
  timezone: v.optional(v.string()),
  /** Who covers while the member is away. */
  backupUserId: v.optional(v.string()),
};
export const profileBodyValidator = v.object(profileBodyFields);
export type ProfileBody = Infer<typeof profileBodyValidator>;

/**
 * Upsert input: every field optional; missing ones keep their stored (or
 * default) value. `null` clears an optional field.
 */
export const profileInputValidator = v.object({
  areas: v.optional(v.array(v.string())),
  ownership: v.optional(v.array(ownershipValidator)),
  skills: v.optional(v.array(v.string())),
  capacity: v.optional(v.number()),
  availability: v.optional(availabilityValidator),
  awayUntil: v.optional(v.union(v.number(), v.null())),
  timezone: v.optional(v.union(v.string(), v.null())),
  backupUserId: v.optional(v.union(v.string(), v.null())),
});
export type ProfileInput = Infer<typeof profileInputValidator>;

export const memberProfileFields = {
  organizationId: v.string(),
  userId: v.string(),
  ...profileBodyFields,
  updatedAt: v.number(),
  /** The member who last edited it (themselves or a `member:manage` holder). */
  updatedBy: v.string(),
};

/** The profile of a member without a row. */
export const DEFAULT_PROFILE: ProfileBody = {
  areas: [],
  ownership: [],
  skills: [],
  capacity: DEFAULT_CAPACITY,
  availability: "available",
};

// ---- Availability ---------------------------------------------------------------

/**
 * Away now: `awayUntil` is still ahead, or availability is `away` with no
 * end date (an `away` whose `awayUntil` has passed is back).
 */
export const isAway = (
  profile: Pick<ProfileBody, "availability" | "awayUntil">,
  now: number
): boolean => {
  if (profile.awayUntil !== undefined) {
    return profile.awayUntil > now;
  }
  return profile.availability === "away";
};

/** Capacity routing counts: halved when `limited`, 0 when away. */
export const effectiveCapacity = (
  profile: Pick<ProfileBody, "availability" | "awayUntil" | "capacity">,
  now: number
): number => {
  if (isAway(profile, now)) {
    return 0;
  }
  return profile.availability === "limited"
    ? profile.capacity / 2
    : profile.capacity;
};

// ---- Tags -----------------------------------------------------------------------

const WHITESPACE_RUN = /\s+/gu;
const TAG_SHAPE = /^[a-z0-9][a-z0-9+#.-]*$/u;

/** `" Node JS "` -> `"node-js"`; null when it is not a valid tag. */
export const normalizeTag = (raw: string): string | null => {
  const tag = raw.trim().toLowerCase().replace(WHITESPACE_RUN, "-");
  if (tag.length === 0 || tag.length > TAG_MAX || !TAG_SHAPE.test(tag)) {
    return null;
  }
  return tag;
};

const normalizeTags = (
  raw: readonly string[],
  max: number,
  label: string
): string[] => {
  const out: string[] = [];
  for (const item of raw) {
    const tag = normalizeTag(item);
    if (tag === null) {
      throw threadError(
        "invalid",
        `"${item.slice(0, TAG_MAX)}" isn't a valid ${label}: use lower-case letters, digits and dashes, at most ${TAG_MAX} characters.`
      );
    }
    if (!out.includes(tag)) {
      out.push(tag);
    }
  }
  if (out.length > max) {
    throw threadError("invalid", `Add at most ${max} ${label}s.`);
  }
  return out;
};

// ---- Path globs -----------------------------------------------------------------

const LEADING_DOT_SLASH = /^(?:\.\/)+/u;
const SLASH_RUN = /\/{2,}/gu;
const TRAILING_SLASH = /\/+$/u;
const SPACE_OR_BACKSLASH = /[\s\\]/u;
/** Lowest printable code point; anything below is a control character. */
const FIRST_PRINTABLE = 0x20;

const hasControlCharacter = (text: string): boolean => {
  for (const char of text) {
    if ((char.codePointAt(0) ?? 0) < FIRST_PRINTABLE) {
      return true;
    }
  }
  return false;
};

/**
 * Why a path glob is rejected, or null when it is fine. Globs are relative
 * to the repo root, at most GLOB_MAX characters, with no `..` segment, no
 * leading `/`, no backslash or whitespace, and `**` only as a whole segment.
 */
export const globProblem = (glob: string): string | null => {
  if (glob.length === 0) {
    return "is empty";
  }
  if (glob.length > GLOB_MAX) {
    return `is longer than ${GLOB_MAX} characters`;
  }
  if (glob.startsWith("/")) {
    return "starts with /; paths are relative to the repository root";
  }
  if (SPACE_OR_BACKSLASH.test(glob) || hasControlCharacter(glob)) {
    return "contains spaces, backslashes or control characters";
  }
  const segments = glob.split("/");
  if (segments.includes("..")) {
    return "contains ..";
  }
  if (segments.some((segment) => segment.includes("**") && segment !== "**")) {
    return "uses ** inside a segment; write it as its own segment (src/**/x)";
  }
  return null;
};

/** Trims, drops a leading `./`, repeated and trailing slashes. */
export const tidyPath = (raw: string): string =>
  raw
    .trim()
    .replace(LEADING_DOT_SLASH, "")
    .replace(SLASH_RUN, "/")
    .replace(TRAILING_SLASH, "");

/** A tidied, valid glob, or throws `invalid` with the reason. */
export const normalizeGlob = (raw: string): string => {
  const glob = tidyPath(raw);
  const problem = globProblem(glob);
  if (problem) {
    throw threadError(
      "invalid",
      `The path "${raw.slice(0, GLOB_MAX)}" ${problem}.`
    );
  }
  return glob;
};

/** `*` within one segment (no `/`): plain wildcard match, no regex. */
const segmentMatches = (pattern: string, text: string): boolean => {
  if (!pattern.includes("*")) {
    return pattern === text;
  }
  const parts = pattern.split("*");
  const first = parts[0] ?? "";
  const last = parts.at(-1) ?? "";
  if (
    text.length < first.length + last.length ||
    !text.startsWith(first) ||
    !text.endsWith(last)
  ) {
    return false;
  }
  let at = first.length;
  const end = text.length - last.length;
  for (const middle of parts.slice(1, -1)) {
    const found = text.indexOf(middle, at);
    if (found < 0 || found + middle.length > end) {
      return false;
    }
    at = found + middle.length;
  }
  return true;
};

/** Whole-path match of glob segments against path segments (`**` = 0+ segments). */
const segmentsMatch = (
  pattern: readonly string[],
  path: readonly string[],
  pi = 0,
  si = 0
): boolean => {
  if (pi === pattern.length) {
    return si === path.length;
  }
  const head = pattern[pi] as string;
  if (head === "**") {
    for (let skip = si; skip <= path.length; skip += 1) {
      if (segmentsMatch(pattern, path, pi + 1, skip)) {
        return true;
      }
    }
    return false;
  }
  if (si === path.length) {
    return false;
  }
  return (
    segmentMatches(head, path[si] as string) &&
    segmentsMatch(pattern, path, pi + 1, si + 1)
  );
};

/**
 * Whether an ownership glob covers a path in the same repository. Supports
 * `*` (within a segment), `**` (any number of segments) and literal
 * segments. A glob also covers everything under a directory it matches, so
 * `src/payments` owns `src/payments/api.ts` (like CODEOWNERS). The path is
 * tidied first; a trailing `/**` or `/*` on it is dropped, so a work path
 * given as `src/payments/**` is treated as the `src/payments` directory.
 */
export const globMatches = (glob: string, rawPath: string): boolean => {
  const pattern = tidyPath(glob);
  let path = tidyPath(rawPath);
  while (path.endsWith("/**") || path.endsWith("/*")) {
    path = path.slice(0, path.lastIndexOf("/"));
  }
  if (globProblem(pattern) !== null || path.length === 0) {
    return false;
  }
  const patternSegments = pattern.split("/");
  const pathSegments = path.split("/");
  // The path itself, or any directory above it.
  return pathSegments.some((_segment, index) =>
    segmentsMatch(patternSegments, pathSegments.slice(0, index + 1))
  );
};

// ---- Normalizing a profile write --------------------------------------------------

const normalizeOwnership = (raw: readonly Ownership[]): Ownership[] => {
  const out: Ownership[] = [];
  for (const entry of raw) {
    const paths: string[] = [];
    for (const path of entry.paths) {
      const glob = normalizeGlob(path);
      if (!paths.includes(glob)) {
        paths.push(glob);
      }
    }
    if (paths.length > MAX_GLOBS_PER_REPO) {
      throw threadError(
        "invalid",
        `Add at most ${MAX_GLOBS_PER_REPO} paths per repository.`
      );
    }
    const existing = out.find(
      (item) => item.repositoryId === entry.repositoryId
    );
    if (existing) {
      // Listed twice: whole repo wins, otherwise the paths merge.
      if (existing.paths.length > 0 && paths.length > 0) {
        existing.paths = [...new Set([...existing.paths, ...paths])].slice(
          0,
          MAX_GLOBS_PER_REPO
        );
      } else {
        existing.paths = [];
      }
      continue;
    }
    out.push({ repositoryId: entry.repositoryId, paths });
  }
  if (out.length > MAX_OWNED_REPOS) {
    throw threadError(
      "invalid",
      `Own at most ${MAX_OWNED_REPOS} repositories.`
    );
  }
  return out;
};

const isTimeZone = (zone: string): boolean => {
  try {
    const format = new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return format.resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
};

const normalizeTimezone = (raw: string): string => {
  const zone = raw.trim();
  if (zone.length === 0 || zone.length > TIMEZONE_MAX || !isTimeZone(zone)) {
    throw threadError(
      "invalid",
      `"${raw.slice(0, TIMEZONE_MAX)}" isn't a time zone; use an IANA name like Europe/Paris.`
    );
  }
  return zone;
};

const normalizeCapacity = (raw: number): number => {
  if (!Number.isInteger(raw) || raw < 0 || raw > MAX_CAPACITY) {
    throw threadError(
      "invalid",
      `Capacity is a whole number from 0 to ${MAX_CAPACITY}.`
    );
  }
  return raw;
};

/** `null` clears, `undefined` keeps the current value. */
const pick = <T>(
  next: T | null | undefined,
  current: T | undefined
): T | undefined => {
  if (next === null) {
    return;
  }
  return next ?? current;
};

/**
 * The profile after applying `input` to `current` (DEFAULT_PROFILE for a
 * member without a row): tags lower-cased and deduped, globs tidied and
 * validated, limits enforced. Throws `invalid` (threadError) with a reason
 * a person can act on. Repository ids and `backupUserId` membership are
 * checked by the caller (they need the database).
 */
export const normalizeProfileInput = (
  input: ProfileInput,
  current: ProfileBody,
  ownerUserId: string
): ProfileBody => {
  const backupUserId = pick(input.backupUserId, current.backupUserId);
  if (backupUserId === ownerUserId) {
    throw threadError("invalid", "Pick someone else as your backup.");
  }
  const timezone = pick(input.timezone, current.timezone);
  const awayUntil = pick(input.awayUntil, current.awayUntil);
  return {
    areas: normalizeTags(input.areas ?? current.areas, MAX_AREAS, "area"),
    ownership: normalizeOwnership(input.ownership ?? current.ownership),
    skills: normalizeTags(input.skills ?? current.skills, MAX_SKILLS, "skill"),
    capacity: normalizeCapacity(input.capacity ?? current.capacity),
    availability: input.availability ?? current.availability,
    ...(awayUntil === undefined ? {} : { awayUntil }),
    ...(timezone === undefined
      ? {}
      : { timezone: normalizeTimezone(timezone) }),
    ...(backupUserId === undefined ? {} : { backupUserId }),
  };
};

/** The editable fields of a stored row (or the default profile). */
export const profileBodyOf = (row: ProfileBody | null): ProfileBody =>
  row
    ? {
        areas: row.areas,
        ownership: row.ownership,
        skills: row.skills,
        capacity: row.capacity,
        availability: row.availability,
        ...(row.awayUntil === undefined ? {} : { awayUntil: row.awayUntil }),
        ...(row.timezone === undefined ? {} : { timezone: row.timezone }),
        ...(row.backupUserId === undefined
          ? {}
          : { backupUserId: row.backupUserId }),
      }
    : { ...DEFAULT_PROFILE };
