import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { ScheduleDraft } from "#/lib/routines.ts";
import { DEFAULT_SCHEDULE } from "#/lib/routines.ts";

// Starting points offered on the empty /routines page; each one prefills the
// routine sheet (`?new=true&template=<id>`). Job-based ones first (support,
// sales, marketing, finance), code ones only for a workspace with git.

export const ROUTINE_TEMPLATE_IDS = [
  "inbox-sweep",
  "pipeline-review",
  "performance-summary",
  "month-end",
  "weekly-summary",
  "morning-brief",
  "follow-up-sweep",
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

/** Templates for any kind of work, shown to everyone. */
const GENERAL_TEMPLATE_IDS: readonly RoutineTemplateId[] = [
  "weekly-summary",
  "morning-brief",
  "follow-up-sweep",
];

/**
 * Code templates, only for a workspace with a git repository. The desktop
 * app works on local folders: no pull requests, so its templates leave work
 * on a branch and skip the PR sweep.
 */
const CODE_TEMPLATE_IDS: readonly RoutineTemplateId[] = IS_DESKTOP
  ? ["dependency-audit", "test-health", "changelog"]
  : ["dependency-audit", "stale-pr-sweep", "changelog"];

/** The routine that fits each kind of work best (onboarding's picks). */
const WORK_TEMPLATE_IDS: Readonly<
  Partial<Record<TeamTemplateId, RoutineTemplateId>>
> = {
  support: "inbox-sweep",
  sales: "pipeline-review",
  marketing: "performance-summary",
  finance: "month-end",
  research: "morning-brief",
  operations: "follow-up-sweep",
  video: "weekly-summary",
};

/** Six cards fill two rows of the grid. */
const MAX_SHOWN = 6;

/**
 * The template cards for a workspace: the ones for its kinds of work first,
 * then the general ones, then (only with a git repository) the code ones.
 */
export const shownTemplateIds = ({
  hasCode,
  works = [],
}: {
  hasCode: boolean;
  works?: readonly TeamTemplateId[];
}): RoutineTemplateId[] => {
  const forWork = works
    .map((work) => WORK_TEMPLATE_IDS[work])
    .filter((id): id is RoutineTemplateId => id !== undefined);
  const jobs: RoutineTemplateId[] =
    forWork.length > 0
      ? forWork
      : ["inbox-sweep", "pipeline-review", "performance-summary"];
  const ordered = [
    ...jobs,
    ...GENERAL_TEMPLATE_IDS,
    ...(hasCode ? CODE_TEMPLATE_IDS : []),
  ];
  const unique = [...new Set(ordered)];
  const code = hasCode ? CODE_TEMPLATE_IDS.slice(0, 2) : [];
  // With a git repository, keep two code templates on screen.
  const rest = unique.filter((id) => !code.includes(id));
  return [...rest.slice(0, MAX_SHOWN - code.length), ...code];
};

export const routineTemplates: Record<RoutineTemplateId, RoutineTemplate> = {
  "inbox-sweep": {
    name: "Daily inbox sweep",
    summary: "New customer messages sorted, with replies drafted.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekdays", time: "08:30" },
    prompt:
      "Go through the customer messages that came in since yesterday. Sort them by urgency, draft a reply to each one that follows our policies, and list anything that needs a person (refunds, angry customers, legal). Don't send anything.",
  },
  "pipeline-review": {
    name: "Monday pipeline review",
    summary: "Where each deal stands and the next step for it.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekly", days: [1], time: "08:30" },
    prompt:
      "Review our open deals and prospects: where each one stands, what changed last week, which ones went quiet, and the next step for each. Draft follow-up messages for the quiet ones. Don't send anything.",
  },
  "performance-summary": {
    name: "Weekly performance summary",
    summary: "How last week's posts and campaigns did, and what to try.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekly", days: [1], time: "10:00" },
    prompt:
      "Summarize how last week's posts, emails and campaigns performed: what worked, what didn't and why you think so. End with three concrete ideas to try this week.",
  },
  "month-end": {
    name: "Month-end checklist",
    summary: "Close the month: what's done, missing or doesn't add up.",
    schedule: {
      ...DEFAULT_SCHEDULE,
      kind: "custom",
      cron: "0 9 28 * *",
    },
    prompt:
      "Prepare our month-end close: list the invoices, expenses and payments still missing or unmatched, check that the totals add up, and draft a one-page summary of the month. Flag anything that looks wrong. Never move money.",
  },
  "weekly-summary": {
    name: "Weekly summary",
    summary: "What got done this week, what's stuck and what's next.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekly", days: [5], time: "16:00" },
    prompt:
      "Summarize the work our team finished in Handoff in the last 7 days, what is still open or stuck, and what needs a decision from us. Keep it to one page, most important first.",
  },
  "morning-brief": {
    name: "Morning news brief",
    summary: "The top news on a topic you follow, with sources.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekdays", time: "08:00" },
    prompt:
      "Research the most important news from the last 24 hours about our industry. Give me five short points, each with a source link and one line on why it matters to us.",
  },
  "follow-up-sweep": {
    name: "Weekly follow-ups",
    summary: "The open loops that need a nudge, and who owes what.",
    schedule: { ...DEFAULT_SCHEDULE, kind: "weekly", days: [1], time: "09:00" },
    prompt:
      "Go through our tasks from the last two weeks and list every open loop: unanswered questions, drafts waiting for review and promised follow-ups. For each one, say who it's waiting on and suggest the next step.",
  },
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
