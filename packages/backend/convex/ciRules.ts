// The CI verdict a merge decision reads, from a head commit's checks. One
// rule for "CI is complete", shared by the merge gate (orchestratorMerge.ts)
// and the CI poll (threadCiPoll.ts). Pure: time comes in as input.
//
// - `failing`: any check failed (reported at once).
// - `passing`: at least one non-skipped check, every non-skipped check done,
//   every `required` name present and passed or skipped, every
//   `checkNames` name present and done (a name still missing
//   NOT_RUN_AFTER_MS after polling started is "not run on this PR" and
//   stops blocking; `required` names never do), and the set unchanged for
//   SETTLE_MS.
// - `none`: zero non-skipped checks for this head after the grace:
//   NONE_GRACE_MS on a repository known to have no CI
//   (`profile.hasCi === false`), NO_CHECKS_GRACE_MS otherwise (path
//   filters, push-only workflows or all jobs skipped trigger nothing).
// - otherwise `pending`.
// Skipped (or neutral) checks are not evidence of a pass by themselves, but
// a skipped expected or required check counts as done.

export interface CiCheck {
  name: string;
  status: "failed" | "passed" | "running" | "skipped";
}

export type CiVerdict = "pending" | "passing" | "failing" | "none";

/** What the repository's runs taught about its CI (repositories.ciProfile). */
export interface CiProfile {
  checkNames: string[];
  hasCi: boolean;
  required: string[];
}

export interface CiVerdictInput {
  checks: readonly CiCheck[];
  /** When polling of this head started. */
  firstSeenAt?: number;
  /** When the check set or any status last changed; absent = not settled. */
  lastChangeAt?: number;
  now: number;
  profile?: CiProfile;
}

export interface CiVerdictResult {
  /** Names of failed checks. */
  failed: string[];
  /** Expected names (profile) not reported yet and still blocking. */
  missing: string[];
  /** Expected `checkNames` that never showed up on this PR (not blocking). */
  notRun: string[];
  verdict: CiVerdict;
}

/** The check set must stay unchanged this long before it counts as passing. */
export const SETTLE_MS = 90_000;
/** An expected (non-required) check missing this long stops blocking. */
export const NOT_RUN_AFTER_MS = 10 * 60_000;
/** Zero checks this long on a repository without CI is `none`. */
export const NONE_GRACE_MS = 3 * 60_000;
/**
 * Zero checks this long on a repository with CI (or not yet profiled) is
 * `none`: the PR triggered nothing. Longer, so slow-to-register CI isn't
 * skipped.
 */
export const NO_CHECKS_GRACE_MS = NOT_RUN_AFTER_MS;

const unique = (names: Iterable<string>): string[] => [...new Set(names)];

/** A stable fingerprint of the check set (sorted `name:status` pairs). */
export const checksHash = (checks: readonly CiCheck[]): string =>
  checks
    .map((check) => `${check.name}:${check.status}`)
    .sort()
    .join("\n");

export const ciVerdict = (input: CiVerdictInput): CiVerdictResult => {
  const { checks, now, profile, firstSeenAt, lastChangeAt } = input;
  const evidence = checks.filter((check) => check.status !== "skipped");
  const failed = unique(
    evidence.filter((check) => check.status === "failed").map((c) => c.name)
  );
  const present = new Set(checks.map((check) => check.name));
  const passedNames = new Set(
    evidence.filter((check) => check.status === "passed").map((c) => c.name)
  );
  const skippedNames = new Set(
    checks.filter((check) => check.status === "skipped").map((c) => c.name)
  );
  const runningNames = new Set(
    checks.filter((check) => check.status === "running").map((c) => c.name)
  );
  const required = unique(profile?.required ?? []);
  const expected = unique(profile?.checkNames ?? []).filter(
    (name) => !required.includes(name)
  );
  const dropMissing =
    firstSeenAt !== undefined && now - firstSeenAt >= NOT_RUN_AFTER_MS;
  const notRun = dropMissing
    ? expected.filter((name) => !present.has(name))
    : [];
  const missing = [...required, ...expected].filter(
    (name) => !(present.has(name) || notRun.includes(name))
  );
  const result = (verdict: CiVerdict): CiVerdictResult => ({
    verdict,
    missing,
    notRun,
    failed,
  });
  if (failed.length > 0) {
    return result("failing");
  }
  if (evidence.length === 0) {
    const grace = profile?.hasCi === false ? NONE_GRACE_MS : NO_CHECKS_GRACE_MS;
    const graceOver = firstSeenAt !== undefined && now - firstSeenAt >= grace;
    return result(graceOver ? "none" : "pending");
  }
  const allDone = runningNames.size === 0;
  const requiredPassed = required.every(
    (name) => passedNames.has(name) || skippedNames.has(name)
  );
  const expectedDone = expected.every(
    (name) =>
      notRun.includes(name) || (present.has(name) && !runningNames.has(name))
  );
  const settled = lastChangeAt !== undefined && now - lastChangeAt >= SETTLE_MS;
  return result(
    allDone && requiredPassed && expectedDone && settled ? "passing" : "pending"
  );
};
