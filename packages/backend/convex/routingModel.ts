import type { ProfileBody } from "./memberProfileModel";
import {
  DEFAULT_PROFILE,
  effectiveCapacity,
  globMatches,
  isAway,
  normalizeTag,
} from "./memberProfileModel";
import type { ThreadPriority, ThreadStatus } from "./threadModel";

// Workload and owner routing (docs/plans/team-launch.md 2.4 and 2.5). Pure:
// no ctx, no clock (`now` is an argument). Callers read each member's open
// assigned threads through `threads.by_organizationId_and_assigneeUserId_and_status`
// (LOAD_STATUSES, LOAD_READ_LIMIT per status), sum them with loadOf, and pass
// the members to rankOwners.

// ---- Workload -------------------------------------------------------------------

/** Load points one open assigned thread costs, by priority. */
export const PRIORITY_WEIGHTS: Readonly<Record<ThreadPriority, number>> = {
  urgent: 8,
  high: 4,
  medium: 2,
  low: 1,
  none: 1,
};

/** Statuses that count toward load. Backlog is parked; closed threads are done. */
export const LOAD_STATUSES = [
  "todo",
  "progress",
  "review",
] as const satisfies readonly ThreadStatus[];

/** Threads read per member and status when computing load. */
export const LOAD_READ_LIMIT = 100;

const LOAD_STATUS_SET: ReadonlySet<ThreadStatus> = new Set(LOAD_STATUSES);

/** Load points of one thread: its priority weight while open, else 0. */
export const threadWeight = (thread: {
  priority?: ThreadPriority;
  status: ThreadStatus;
}): number =>
  LOAD_STATUS_SET.has(thread.status)
    ? PRIORITY_WEIGHTS[thread.priority ?? "none"]
    : 0;

/** A member's load: the sum of their assigned threads' weights. */
export const loadOf = (
  threads: readonly { priority?: ThreadPriority; status: ThreadStatus }[]
): number => threads.reduce((sum, thread) => sum + threadWeight(thread), 0);

/** `assignedAt` of the member's newest assigned thread (the routing tie-break). */
export const lastAssignedAtOf = (
  threads: readonly { assignedAt?: number }[]
): number | undefined => {
  let newest: number | undefined;
  for (const thread of threads) {
    if (
      thread.assignedAt !== undefined &&
      (newest === undefined || thread.assignedAt > newest)
    ) {
      newest = thread.assignedAt;
    }
  }
  return newest;
};

/**
 * `load / capacity`. A capacity of 0 (or less) means "not taking work": the
 * ratio is then `load + 1`, always at or over 1 (overloaded), and ranking
 * puts such members after everyone with capacity (hasNoCapacity).
 */
export const loadRatioOf = (load: number, capacity: number): number =>
  capacity > 0 ? load / capacity : load + 1;

/** Effective capacity 0: only a last resort for routing. */
export const hasNoCapacity = (summary: Pick<LoadSummary, "capacity">) =>
  summary.capacity <= 0;

export interface LoadSummary {
  /** Effective capacity: halved when limited, 0 when away. */
  capacity: number;
  load: number;
  loadRatio: number;
  /** At or over capacity: new work would put them over. */
  overloaded: boolean;
}

export const loadSummary = (
  load: number,
  profile: ProfileBody | null,
  now: number
): LoadSummary => {
  const capacity = effectiveCapacity(profile ?? DEFAULT_PROFILE, now);
  const loadRatio = loadRatioOf(load, capacity);
  return { load, capacity, loadRatio, overloaded: loadRatio >= 1 };
};

/** "6/10", "3/2.5". */
export const loadText = (load: number, capacity: number): string => {
  const show = (value: number) =>
    Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${show(load)}/${show(capacity)}`;
};

// ---- Matching -------------------------------------------------------------------

/** Match scores (2.5). */
export const MATCH_SCORES = { path: 3, repo: 2, area: 2, skill: 1 } as const;
/** Medium / low / none work: candidates need at least this score. */
export const ROUTINE_MIN_SCORE = 2;
/** Ranked owners returned. */
export const MAX_RANKED = 5;

export interface RoutingWork {
  areas?: readonly string[];
  /** Repo-relative paths (or directories) the work touches. */
  paths?: readonly string[];
  priority: ThreadPriority;
  repositoryId?: string;
  /** Display name for reasons (`acme/api`). */
  repositoryName?: string;
  skills?: readonly string[];
}

export interface RoutingMember {
  handle: string;
  /** Guests have no profile and are never routed to. */
  isGuest: boolean;
  /** `assignedAt` of their newest assigned thread (lastAssignedAtOf). */
  lastAssignedAt?: number;
  /** loadOf their open assigned threads. */
  load: number;
  /** null = no row (DEFAULT_PROFILE). */
  profile: ProfileBody | null;
  userId: string;
}

export interface Match {
  score: number;
  /** "owns acme/api src/payments/**", "owns billing", "knows postgres". */
  why: string;
}

const tagsOf = (raw: readonly string[] | undefined): string[] =>
  (raw ?? [])
    .map((item) => normalizeTag(item))
    .filter((tag): tag is string => tag !== null);

/** A member's best match for the work, or null (score 0: not a candidate). */
export const matchOf = (
  work: RoutingWork,
  profile: ProfileBody
): Match | null => {
  const repo = work.repositoryName ?? "the repository";
  const owned = work.repositoryId
    ? profile.ownership.find((item) => item.repositoryId === work.repositoryId)
    : undefined;
  if (owned && owned.paths.length > 0) {
    for (const glob of owned.paths) {
      if ((work.paths ?? []).some((path) => globMatches(glob, path))) {
        return { score: MATCH_SCORES.path, why: `owns ${repo} ${glob}` };
      }
    }
  }
  if (owned && owned.paths.length === 0) {
    return { score: MATCH_SCORES.repo, why: `owns ${repo}` };
  }
  const area = tagsOf(work.areas).find((tag) => profile.areas.includes(tag));
  if (area) {
    return { score: MATCH_SCORES.area, why: `owns ${area}` };
  }
  const skill = tagsOf(work.skills).find((tag) => profile.skills.includes(tag));
  if (skill) {
    return { score: MATCH_SCORES.skill, why: `knows ${skill}` };
  }
  return null;
};

// ---- Ranking --------------------------------------------------------------------

export interface RankedOwner extends LoadSummary {
  /** Set when ranked as the backup of an away owner (that owner's user id). */
  coversForUserId?: string;
  handle: string;
  /** One line: "owns acme/api src/payments/**, load 6/10". */
  reason: string;
  score: number;
  userId: string;
}

interface Candidate {
  coversFor?: RoutingMember;
  match: Match;
  member: RoutingMember;
  summary: LoadSummary;
}

const profileOf = (member: RoutingMember): ProfileBody =>
  member.profile ?? DEFAULT_PROFILE;

/** Members with capacity before members without (capacity 0: last resort). */
const byCapacity = (a: Candidate, b: Candidate): number =>
  Number(hasNoCapacity(a.summary)) - Number(hasNoCapacity(b.summary));

/** Least recently assigned first (never assigned first of all), then handle. */
const byTieBreak = (a: Candidate, b: Candidate): number => {
  const aAt = a.member.lastAssignedAt ?? Number.NEGATIVE_INFINITY;
  const bAt = b.member.lastAssignedAt ?? Number.NEGATIVE_INFINITY;
  if (aAt !== bAt) {
    return aAt < bAt ? -1 : 1;
  }
  return a.member.handle.localeCompare(b.member.handle);
};

const reasonOf = (candidate: Candidate, now: number): string => {
  const { match, member, summary, coversFor } = candidate;
  const parts = [
    coversFor
      ? `covers for @${coversFor.handle} (away), who ${match.why}`
      : match.why,
    `load ${loadText(summary.load, summary.capacity)}`,
  ];
  const profile = profileOf(member);
  if (profile.availability === "limited" && !isAway(profile, now)) {
    parts.push("limited");
  }
  if (summary.overloaded) {
    parts.push("over capacity");
  }
  return parts.join(", ");
};

/**
 * Away owners hand their score to an available backup when no top-score
 * owner is left (2.5 rule 1). A backup already matching at least as well
 * keeps their own entry.
 */
const withBackups = (
  scored: readonly Candidate[],
  available: Candidate[],
  members: readonly RoutingMember[],
  now: number
): Candidate[] => {
  const topScore = Math.max(0, ...scored.map((item) => item.match.score));
  if (available.some((item) => item.match.score === topScore)) {
    return available;
  }
  const out = [...available];
  const awayOwners = scored.filter((item) => item.match.score === topScore);
  for (const owner of awayOwners) {
    const backupId = profileOf(owner.member).backupUserId;
    const backup = members.find(
      (member) =>
        member.userId === backupId &&
        !member.isGuest &&
        !isAway(profileOf(member), now)
    );
    if (!backup) {
      continue;
    }
    const index = out.findIndex((item) => item.member.userId === backupId);
    if (index >= 0 && (out[index] as Candidate).match.score >= topScore) {
      continue;
    }
    const entry: Candidate = {
      member: backup,
      match: { score: topScore, why: owner.match.why },
      summary: loadSummary(backup.load, backup.profile, now),
      coversFor: owner.member,
    };
    if (index >= 0) {
      out[index] = entry;
    } else {
      out.push(entry);
    }
  }
  return out;
};

const isCritical = (priority: ThreadPriority) =>
  priority === "urgent" || priority === "high";

/**
 * Who should own a piece of work, best first (at most MAX_RANKED).
 *
 * - Score: 3 a path glob matches a work path in the same repo; 2 they own
 *   the whole repo or a matching area; 1 a matching skill; 0 not a candidate.
 * - Guests and away members are dropped; when no top-score owner is left, an
 *   away owner's available backup takes their score.
 * - Urgent / high: only the highest score, lowest load ratio first. Load
 *   never disqualifies; a pick at or over capacity has `overloaded: true`.
 * - Medium / low / none: score 2 or more, load ratio ascending then score
 *   descending, and anyone at ratio >= 1 is skipped while someone under 1
 *   exists.
 * - Ties: least recently assigned, then handle. No candidate: [].
 */
export const rankOwners = (
  work: RoutingWork,
  members: readonly RoutingMember[],
  now: number
): RankedOwner[] => {
  const scored: Candidate[] = [];
  for (const member of members) {
    if (member.isGuest) {
      continue;
    }
    const match = matchOf(work, profileOf(member));
    if (match) {
      scored.push({
        member,
        match,
        summary: loadSummary(member.load, member.profile, now),
      });
    }
  }
  const available = withBackups(
    scored,
    scored.filter((item) => !isAway(profileOf(item.member), now)),
    members,
    now
  );
  let ranked: Candidate[];
  if (isCritical(work.priority)) {
    const best = Math.max(0, ...available.map((item) => item.match.score));
    ranked = available
      .filter((item) => item.match.score === best)
      .sort(
        (a, b) =>
          byCapacity(a, b) ||
          a.summary.loadRatio - b.summary.loadRatio ||
          byTieBreak(a, b)
      );
  } else {
    const eligible = available
      .filter((item) => item.match.score >= ROUTINE_MIN_SCORE)
      .sort(
        (a, b) =>
          byCapacity(a, b) ||
          a.summary.loadRatio - b.summary.loadRatio ||
          b.match.score - a.match.score ||
          byTieBreak(a, b)
      );
    const withRoom = eligible.filter((item) => item.summary.loadRatio < 1);
    ranked = withRoom.length > 0 ? withRoom : eligible;
  }
  return ranked.slice(0, MAX_RANKED).map((item) => ({
    userId: item.member.userId,
    handle: item.member.handle,
    score: item.match.score,
    ...item.summary,
    reason: reasonOf(item, now),
    ...(item.coversFor ? { coversForUserId: item.coversFor.userId } : {}),
  }));
};
