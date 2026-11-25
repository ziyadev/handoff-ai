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
// `checkNames` are learned from recent PR heads only (`expectedPrCheckNames`):
// a check that only runs on default-branch pushes (Dependabot, deploys) is
// never expected on a PR.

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

/**
 * Apps whose checks run on default-branch pushes or schedules, never on a
 * PR head (Dependabot's update runs), so they are never expected there.
 */
const NON_PR_APPS: ReadonlySet<string> = new Set(["dependabot"]);
const NON_PR_NAME = /^dependabot\b/iu;

/** A check from an app (or named after one) that never runs on PR heads. */
export const isNonPrCheck = (check: { app?: string; name: string }) =>
  (check.app !== undefined && NON_PR_APPS.has(check.app.toLowerCase())) ||
  NON_PR_NAME.test(check.name);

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
  // A non-PR app's name in an older profile (learned from default-branch
  // pushes) is never expected on a PR head.
  const expected = unique(profile?.checkNames ?? []).filter(
    (name) => !(required.includes(name) || isNonPrCheck({ name }))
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

// ---- Profile learning ---------------------------------------------------------------

/** A check as profile learning reads it (`app`: the check run's app slug). */
export interface ProfileCheck {
  app?: string;
  name: string;
  status: CiCheck["status"];
}

/**
 * The check names to expect on a PR head, learned from recent PR heads
 * (never from default-branch pushes): a name counts when it ran (not
 * skipped) on at least half of the heads read, so a path-filtered job seen
 * once doesn't hold every PR. Non-PR apps (`isNonPrCheck`) never count.
 */
export const expectedPrCheckNames = (
  prHeads: readonly (readonly ProfileCheck[])[]
): string[] => {
  const counts = new Map<string, number>();
  for (const checks of prHeads) {
    const names = new Set(
      checks
        .filter((check) => check.status !== "skipped" && !isNonPrCheck(check))
        .map((check) => check.name)
    );
    for (const name of names) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const needed = Math.max(1, Math.ceil(prHeads.length / 2));
  return [...counts]
    .filter(([, count]) => count >= needed)
    .map(([name]) => name)
    .sort();
};
