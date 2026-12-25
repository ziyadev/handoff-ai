import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { ScheduleDraft } from "#/lib/routines.ts";
import { DEFAULT_SCHEDULE } from "#/lib/routines.ts";

// Starting points offered on the empty /routines page; each one prefills the
// routine sheet (`?new=true&template=<id>`).

export const ROUTINE_TEMPLATE_IDS = [
  "dependency-audit",
  "stale-pr-sweep",
  "test-health",
  "changelog",
] as const;
export type RoutineTemplateId = (typeof ROUTINE_TEMPLATE_IDS)[number];

export interface RoutineTemplate {
  name: string;
  prompt: string;
  schedule: ScheduleDraft;
  /** One line under the name on the template card. */
  summary: string;
}

/**
 * The desktop app works on local folders: no pull requests, so its templates
 * leave work on a branch and skip the PR sweep.
 */
export const shownTemplateIds: readonly RoutineTemplateId[] = IS_DESKTOP
  ? ["dependency-audit", "test-health", "changelog"]
  : ["dependency-audit", "stale-pr-sweep", "changelog"];

export const routineTemplates: Record<RoutineTemplateId, RoutineTemplate> = {
  "dependency-audit": {
    name: "Weekly dependency audit",
    summary: "Upgrades safe dependencies and flags the risky ones.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekly", days: [1], time: "09:00" },
    prompt: `Audit this repository's dependencies. List outdated packages and known vulnerabilities, upgrade the safe patch and minor versions, run the tests and ${IS_DESKTOP ? "leave the upgrade on a branch for review" : "open a pull request"}. List anything that needs a major upgrade instead of doing it.`,
  },
  "stale-pr-sweep": {
    name: "Daily stale PR sweep",
    summary: "Summarises pull requests that have gone quiet.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekdays", time: "09:00" },
    prompt:
      "Review the open pull requests with no activity in the last 7 days. For each one, summarise its state, what is blocking it and the next step. Rebase the ones that only need a rebase, and post the summary in this thread.",
  },
  "test-health": {
    name: "Nightly test run",
    summary: "Runs the test suite and reports what broke.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekdays", time: "02:00" },
    prompt:
      "Run the full test suite. If anything fails, find the commit that broke it and explain why. Don't change any code; report what failed and the likely fix.",
  },
  changelog: {
    name: "Weekly changelog summary",
    summary: "Turns last week's merges into release notes.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekly", days: [5], time: "16:00" },
    prompt: `Summarise the changes merged to the default branch in the last 7 days as a changelog. Group them into features, fixes and internal changes, ${IS_DESKTOP ? "name each commit" : "link each pull request"} and call out anything users will notice.`,
  },
};
