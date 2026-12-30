import { compose } from "@handoff/backend/convex/marks/compose";
import type { MarkId, StoredMark } from "@handoff/backend/convex/marks/stored";
import {
  LEAD_MARK_ID,
  libraryMark,
  MARKS,
  specOf,
} from "@handoff/backend/convex/marks/stored";
import type { MarkSpec, State } from "@handoff/backend/convex/marks/types";
import type { RoleIcon } from "@handoff/backend/convex/roleLook";
import type { OrchestratorIcon } from "#/lib/team-types.ts";
import type { AgentParticipant } from "#/lib/thread-types.ts";

// Which mark an agent wears, and which of the eight states it shows. An agent
// keeps the mark someone picked; until then it gets the library mark for its
// job, else one composed from its name (the same name always gives the same
// mark). The face and colour agents stored before marks only hint at the job.

export type { StoredMark } from "@handoff/backend/convex/marks/stored";

/** What an agent's mark is read from; every field is optional. */
export interface MarkSource {
  /** The icon stored before marks existed. */
  icon?: OrchestratorIcon | RoleIcon;
  mark?: StoredMark;
  name?: string;
}

/** What an agent does, read from its name: first match wins. */
const JOB_MARKS: readonly (readonly [RegExp, MarkId])[] = [
  [
    /secur|appsec|infosec|vuln|guard|complian|secret|credential|leak|pentest/u,
    "security",
  ],
  [/triag|\bsort|intake/u, "triage"],
  [/research|explor|scout/u, "research"],
  [/investigat|diagnos|debug|\bscan/u, "investigator"],
  [/clean|refactor|tidy|\blint/u, "cleanup"],
  [/fix|repair|patch|\bbugs?\b|maintain|builder/u, "fixer"],
  [/review|audit|inspect|critic/u, "reviewer"],
  [/\bqa\b|quality|verif/u, "qa"],
  [/test|smoke|canary|sanity/u, "tests"],
  [/perf|speed|optimi[sz]|bench|latency/u, "performance"],
  [/analy[sz]|analytic|metric|insight|report/u, "analytics"],
  [/translat|locali[sz]|i18n|\bl10n\b/u, "translator"],
  [/design|\bu[ix]\b|styl|frontend/u, "designer"],
  [/\bdocs?\b|document|writ|scribe|changelog/u, "docs"],
  [/data|\bsql\b|migrat|schema|warehouse/u, "data"],
  [/deploy|releas|\bship|launch/u, "release"],
  [/billing|invoic|payment|financ/u, "billing"],
  [/mobile|\bios\b|android/u, "mobile"],
  [/support|help ?desk|customer/u, "support"],
  [/schedul|\bcron\b|calendar/u, "scheduler"],
  [/night/u, "night"],
  [/\bops\b|devops|infra|platform|shell|\bcli\b/u, "infra"],
  [/architect|planner|workflow|pipeline/u, "architect"],
];

/** Old icons that named a job. The others say nothing about one. */
const ICON_MARKS: Partial<Record<OrchestratorIcon | RoleIcon, MarkId>> = {
  bug: "fixer",
  database: "data",
  eye: "reviewer",
  "file-text": "docs",
  flask: "qa",
  gauge: "performance",
  palette: "designer",
  radar: "investigator",
  rocket: "release",
  search: "investigator",
  shield: "security",
  terminal: "infra",
  workflow: "architect",
  wrench: "fixer",
};

/** A specialist's old icon, when it says something: "shield" was the default. */
export const specialistIcon = (
  icon: OrchestratorIcon | undefined
): OrchestratorIcon | undefined => (icon === "shield" ? undefined : icon);

/** An agent nobody named: known by its harness, or a draft still blank. */
export const GENERIC_MARK: MarkSpec = libraryMark("infra");
export const LEAD_MARK: MarkSpec = libraryMark(LEAD_MARK_ID);

const DISPLAY_SUFFIX = /[\s-]+\d+$/u;
const NON_KEY = /[^a-z0-9]+/gu;
const EDGE_DASHES = /^-+|-+$/gu;

/** "Fixer 2" and "fixer-2" are the role "fixer". */
export const roleKeyOf = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(DISPLAY_SUFFIX, "")
    .replace(NON_KEY, "-")
    .replace(EDGE_DASHES, "");

/** The library mark for the job an agent's name (or old icon) describes. */
const jobMarkOf = ({ icon, name }: MarkSource): MarkId | undefined => {
  const words = (name ?? "").toLowerCase();
  const byName = JOB_MARKS.find(([pattern]) => pattern.test(words))?.[1];
  return byName ?? (icon ? ICON_MARKS[icon] : undefined);
};

/** Composing takes a few frames, and lists ask for the same agent often. */
const composed = new Map<string, MarkSpec>();
const MAX_COMPOSED = 200;

const composedFor = (name: string): MarkSpec => {
  const key = roleKeyOf(name);
  const known = composed.get(key);
  if (known) {
    return known;
  }
  const spec = compose(key, "", MARKS, 0);
  if (composed.size >= MAX_COMPOSED) {
    composed.clear();
  }
  composed.set(key, spec);
  return spec;
};

/** The mark an agent wears, in the form its row stores. */
export const resolveMark = (source: MarkSource): StoredMark => {
  if (source.mark) {
    return source.mark;
  }
  const job = jobMarkOf(source);
  if (job) {
    return { kind: "library", id: job };
  }
  if (!source.name || roleKeyOf(source.name) === "") {
    return { kind: "library", id: "infra" };
  }
  const { small: _small, ...spec } = composedFor(source.name);
  return { kind: "custom", spec: spec as MarkSpec } as StoredMark;
};

/** What to draw for an agent. */
export const markSpecFor = (source: MarkSource): MarkSpec => {
  if (!(source.mark || jobMarkOf(source))) {
    return source.name && roleKeyOf(source.name) !== ""
      ? composedFor(source.name)
      : GENERIC_MARK;
  }
  return specOf(resolveMark(source));
};

const WAITING = /^Waiting\b/u;
const THINKING = /^(?:Thinking|Reading|Looking|Checking|Planning)\b/u;

/** What an agent's mark shows, from its status and the step it is on. */
export const markStateOf = (
  agent: Pick<AgentParticipant, "activity" | "live" | "status">
): State => {
  const { activity, live, status } = agent;
  if (status === "needs-you") {
    return "question";
  }
  // The lead rests as "done" while the agents it handed work to still run.
  if (status === "done" && WAITING.test(activity ?? "")) {
    return "waiting";
  }
  if (status !== "working") {
    return status;
  }
  if (live?.draft || live?.phase === "writing") {
    return "working";
  }
  const step = live?.label ?? activity ?? "";
  if (WAITING.test(step)) {
    return "waiting";
  }
  return THINKING.test(step) || live?.phase === "thinking"
    ? "thinking"
    : "working";
};

/** The mark's state for the tone a session row's status dot has. */
export const TONE_MARK_STATE = {
  attention: "question",
  done: "done",
  error: "error",
  idle: "idle",
  working: "working",
} as const satisfies Record<string, State>;
