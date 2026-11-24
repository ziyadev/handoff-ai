// Merge-gate refusals the merge tool checks before merging: unresolved
// review feedback, risky changes that need a person, and which failing
// checks a `ci_scope` decision may waive. Stub: filled in and wired into
// orchestratorMerge.ts by workstream D1a; today nothing refuses.

/** Why the PR can't merge because of its reviews; null = no objection. */
export const reviewRefusal = (_input: { number: number }): string | null =>
  null;

/** Why the PR can't merge because of its risk; null = no objection. */
export const riskRefusal = (_input: { number: number }): string | null => null;

/** Whether a failing check may be waived by the thread's decisions. */
export const waiverAllowed = (_input: {
  checkName: string;
  waived: readonly string[];
}): boolean => false;
