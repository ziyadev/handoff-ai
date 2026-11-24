// The CI verdict a merge decision reads, from a head commit's checks.
// Stub: workstream D1a replaces the rule (required checks, `none` when the
// repository has no CI); workstream D1b calls it. Today's rule: any failed
// check fails; otherwise passing once at least one check ran and all are
// done; otherwise pending.

export interface CiCheck {
  name: string;
  status: "failed" | "passed" | "running" | "skipped";
}

export type CiVerdict = "pending" | "passing" | "failing" | "none";

export const ciVerdict = (input: { checks: readonly CiCheck[] }): CiVerdict => {
  const { checks } = input;
  if (checks.some((check) => check.status === "failed")) {
    return "failing";
  }
  const allDone = checks.every((check) => check.status !== "running");
  return checks.length > 0 && allDone ? "passing" : "pending";
};
