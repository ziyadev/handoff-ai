import type { AgentSays, YourStep } from "./agentSays";
import {
  clip,
  forPersonOf,
  isOwnSignIn,
  RECONNECT_HREF,
  YOUR_STEPS_MAX,
} from "./agentSays";
import type { PresentedFile } from "./presentedFileModel";

// The Home chat's task card (docs: the Home chat contract): one living card
// per task a chat started, built from the task's data and from what its
// agents stated for the person (agentSays.ts: forPerson, kind, ready), never
// from guessing at what a model wrote for the lead. It says, in plain words: where the task stands
// (a pill), what's done (its plan), what the person gets (files, teams),
// who works on it, and what happens next or exactly what the person must
// do. The same model feeds the chat's back-report line and the "Where are
// we?" summary. Pure module: the web app imports its types.

export type CardStatus = "working" | "needs-you" | "ready" | "done" | "stopped";

export const CARD_STATUS_LABEL: Record<CardStatus, string> = {
  working: "Working",
  "needs-you": "Needs you",
  ready: "Ready for you",
  done: "Done",
  stopped: "Stopped",
};

/** Bullets "What's done" shows at most. */
export const DONE_MAX = 3;
/** Files "What you get" lists at most. */
export const RESULT_FILES_MAX = 6;
const TITLE_MAX = 80;
const BULLET_MAX = 90;
const NEXT_MAX = 160;
const LINE_MAX = 140;

type TaskStatus =
  | "backlog"
  | "todo"
  | "progress"
  | "review"
  | "done"
  | "failed"
  | "cancelled";

/** One agent on the task: an agent role (peek `role:`) or a team (`team:`). */
export interface CardMember {
  /** An orchestrator's tile icon. */
  icon?: string;
  /** The task's lead (Handoff's logo). */
  isLead?: boolean;
  key: string;
  kind: "role" | "team";
  name: string;
  roleId?: string;
  /** Its peek slug (role or orchestrator slug); none for a gone role. */
  slug?: string;
  working: boolean;
}

/** A team (orchestrator) or agent role the task created for the person. */
/** One agent on a team the task made: what it does for the person. */
export interface CardTeamAgent {
  /** The first job the agent offered when it was made ("Write this week's posts"). */
  firstJob?: string;
  name: string;
  purpose: string;
  roleId?: string;
  slug: string;
}

export interface CardTeam {
  /** A team's agents (its active roles), for its "Your team" card. */
  agents?: CardTeamAgent[];
  kind: "role" | "team";
  name: string;
  slug: string;
}

/** First jobs a new team offers as one-click buttons. */
export const STARTERS_MAX = 3;
const STARTER_MAX = 60;

/** A worker's or specialist's report (or turn update), for the status gate. */
export interface GateReport {
  at: number;
  authorKey: string;
  /** What the agent stated (absent on old rows). */
  says?: AgentSays;
  /** Its own words, for old rows without `says`. */
  summary?: string;
  /** A report card's verdict (old rows without `says`). */
  verdict?: "action-needed" | "blocked" | "clear";
}

export interface TaskCardInput {
  /** A pending approval's question, if any. */
  approval?: { question: string } | null;
  /** The open question for the person (request_human), with its fields. */
  ask?: { question: string; says?: AgentSays } | null;
  /** The task needs a person (an escalation, an open ask). */
  attention?: string;
  files: readonly PresentedFile[];
  key: string;
  members: readonly CardMember[];
  /** Reports and turn updates, any order (the gate reads the latest per author). */
  reports: readonly GateReport[];
  /** The newest run is blocked on its sign-in (threadModel.blockedSignIn). */
  signIn?: AgentSays | null;
  status: TaskStatus;
  teams: readonly CardTeam[];
  title: string;
  todos: readonly { status: string; title: string }[];
}

export type CardAction =
  | { kind: "answer"; label: string }
  | { kind: "open-file"; label: string; path: string }
  | { kind: "open-task"; label: string }
  | { kind: "peek"; label: string; peek: string }
  | { href: string; kind: "fix"; label: string };

export interface TaskCardView {
  action?: CardAction;
  done: string[];
  files: PresentedFile[];
  key: string;
  /** A one-line plain summary for "Where are we?" ("needs your address"). */
  line: string;
  members: CardMember[];
  /** What happens next, or what the person must do. */
  next: string;
  /** Reviewers whose issues are still open (the gate held "done" back). */
  openReview: string[];
  /** One-click first jobs for the team the task made ("Write this week's posts"). */
  starters: string[];
  status: CardStatus;
  statusLabel: string;
  /** Steps only the person can take, as a checklist (at most 5). */
  steps: YourStep[];
  teams: CardTeam[];
  title: string;
}

/**
 * The status gate: authors whose latest report says the work isn't ready
 * (`ready: false`; old rows: a report card whose verdict isn't clear). A
 * task with one is never "done" to the person: it stays Working until that
 * agent reports again with ready.
 */
export const openReviewIssues = (reports: readonly GateReport[]): string[] => {
  const latest = new Map<string, GateReport>();
  for (const report of reports) {
    const seen = latest.get(report.authorKey);
    if (!seen || seen.at <= report.at) {
      latest.set(report.authorKey, report);
    }
  }
  const open: string[] = [];
  for (const report of latest.values()) {
    const notReady = report.says
      ? !report.says.ready
      : report.verdict !== undefined && report.verdict !== "clear";
    if (notReady) {
      open.push(report.authorKey);
    }
  }
  return open.sort();
};

const isOpenTask = (status: TaskStatus) =>
  status !== "done" && status !== "failed" && status !== "cancelled";

const cardStatus = (input: TaskCardInput, openReview: string[]): CardStatus => {
  if (input.status === "cancelled") {
    return "stopped";
  }
  if (input.status === "failed") {
    return "needs-you";
  }
  const waiting =
    Boolean(input.ask || input.approval || input.signIn) ||
    input.attention === "needs-you";
  if (isOpenTask(input.status) && waiting) {
    return "needs-you";
  }
  if (input.status === "done") {
    if (openReview.length > 0) {
      return "working";
    }
    return input.files.length > 0 || input.teams.length > 0 ? "ready" : "done";
  }
  return input.status === "review" ? "ready" : "working";
};

/** Kinds whose line says what got done ("I ran the numbers for March"). */
const DONE_KINDS = new Set<AgentSays["kind"]>(["done", "progress"]);

/** What the agents said they did, oldest first (reports with fields only). */
const saidDone = (reports: readonly GateReport[]): string[] =>
  [...reports]
    .sort((a, b) => a.at - b.at)
    .flatMap((report) =>
      report.says && DONE_KINDS.has(report.says.kind)
        ? [clip(report.says.forPerson, BULLET_MAX)]
        : []
    );

/**
 * "What's done": the latest DONE_MAX lines the agents wrote for the person;
 * a task whose reports carry none (old data) shows its plan's done items.
 */
const doneBullets = (input: TaskCardInput): string[] => {
  const said = saidDone(input.reports);
  const lines =
    said.length > 0
      ? said
      : input.todos
          .filter((todo) => todo.status === "done")
          .map((todo) => clip(todo.title, BULLET_MAX));
  return [...new Set(lines.filter(Boolean))].slice(-DONE_MAX);
};

/** The step being worked on, or the first one still ahead. */
const comingUp = (todos: TaskCardInput["todos"]): string => {
  const now =
    todos.find((todo) => todo.status === "in_progress") ??
    todos.find((todo) => todo.status === "pending");
  return now ? clip(now.title, NEXT_MAX) : "";
};

const fileWord = (file: PresentedFile): string =>
  file.kind === "folder" ? "folder" : "file";

interface Next {
  action?: CardAction;
  line: string;
  next: string;
}

/**
 * Handoff's own AI sign-in needs the person (the run's typed auth failure,
 * or an ask of kind setup-problem on handoff-ai-login): one Reconnect button.
 */
const signInNext = (input: TaskCardInput): Next | null => {
  const says = [input.signIn, input.ask?.says].find(isOwnSignIn);
  if (!says) {
    return null;
  }
  const what = says.service ?? "your account";
  return {
    next: `Your ${what} sign-in needs a refresh. Reconnect it and the work goes on.`,
    line: `needs you to reconnect ${what}`,
    action: {
      kind: "fix",
      label: says.service ? `Reconnect ${says.service}` : "Reconnect",
      href: RECONNECT_HREF,
    },
  };
};

/** The person's own steps, when the ask says it is steps-for-you. */
const askSteps = (ask: TaskCardInput["ask"]): YourStep[] =>
  ask?.says?.kind === "steps-for-you"
    ? (ask.says.steps ?? []).slice(0, YOUR_STEPS_MAX)
    : [];

const askNext = (ask: NonNullable<TaskCardInput["ask"]>): Next => {
  const line = forPersonOf(ask.says, ask.question, NEXT_MAX);
  const steps = askSteps(ask);
  if (steps.length > 0) {
    return {
      next: line || "A few steps only you can do:",
      line: `has ${steps.length === 1 ? "a step" : `${steps.length} steps`} for you`,
      action: { kind: "answer", label: "I've done these" },
    };
  }
  return {
    next: line || "Your team has a question for you.",
    line:
      ask.says?.kind === "choice"
        ? "has a choice for you"
        : "has a question for you",
    action: { kind: "answer", label: "Answer" },
  };
};

const needsYouNext = (input: TaskCardInput): Next => {
  if (input.status === "failed") {
    return {
      next: "It stopped before it finished. Open it and reply to try again.",
      line: "stopped before it finished",
      action: { kind: "open-task", label: "Open" },
    };
  }
  const reconnect = signInNext(input);
  if (reconnect) {
    return reconnect;
  }
  if (input.ask) {
    return askNext(input.ask);
  }
  if (input.approval) {
    return {
      next:
        clip(input.approval.question, NEXT_MAX) ||
        "Your team wants your OK before going on.",
      line: "wants your OK",
      action: { kind: "answer", label: "Review" },
    };
  }
  return {
    next: "Your team is stuck and needs you. Open it to see why.",
    line: "is stuck",
    action: { kind: "open-task", label: "Open" },
  };
};

/** The first jobs the task's new team offers (each agent's own first job). */
const startersOf = (teams: readonly CardTeam[]): string[] => {
  const jobs = teams
    .flatMap((team) => team.agents ?? [])
    .map((agent) => clip(agent.firstJob ?? "", STARTER_MAX))
    .filter((job) => job.length > 0);
  return [...new Set(jobs)].slice(0, STARTERS_MAX);
};

/** The newest line an agent wrote for the person, if any. */
const latestSaid = (reports: readonly GateReport[]): string => {
  const said = saidDone(reports);
  return said.at(-1) ?? "";
};

const readyNext = (input: TaskCardInput): Next => {
  const madeTeam = input.teams.find((item) => item.kind === "team");
  if (madeTeam && startersOf(input.teams).length > 0) {
    return {
      next: `Your ${madeTeam.name} team is ready. Pick a first job for it.`,
      line: `your ${madeTeam.name} team is ready`,
    };
  }
  const [file] = input.files;
  if (file) {
    return {
      next: `${file.name} is ready. Open it and tell Handoff what to change.`,
      line: `${file.name} is ready to open`,
      action: {
        kind: "open-file",
        label: `Open ${fileWord(file)}`,
        path: file.path,
      },
    };
  }
  const [team] = input.teams;
  if (team) {
    return {
      next: `Your new ${team.kind === "team" ? "team" : "agent"}, ${team.name}, is ready. Say hi or give it work.`,
      line: `${team.name} is ready`,
      action: {
        kind: "peek",
        label: `Meet ${team.name}`,
        peek: `${team.kind}:${team.slug}`,
      },
    };
  }
  return {
    next: latestSaid(input.reports) || "Ready for you to look at.",
    line: "ready for you to look at",
    action: { kind: "open-task", label: "Open" },
  };
};

const workingNext = (input: TaskCardInput, openReview: string[]): Next => {
  if (openReview.length > 0) {
    return {
      next: "A last check found something to fix. Your team is fixing it.",
      line: "fixing what the last check found",
    };
  }
  if (input.status === "backlog") {
    return {
      next: "Saved for later. Nothing starts yet.",
      line: "saved for later",
    };
  }
  const step = comingUp(input.todos);
  if (step) {
    return { next: `Now: ${step}`, line: `working on: ${step.toLowerCase()}` };
  }
  const said = latestSaid(input.reports);
  return said
    ? { next: said, line: "working on it" }
    : {
        next: "Your team is on it. Results show up here.",
        line: "getting started",
      };
};

const nextStep = (
  input: TaskCardInput,
  status: CardStatus,
  openReview: string[]
): Next => {
  if (status === "needs-you") {
    return needsYouNext(input);
  }
  if (status === "ready") {
    return readyNext(input);
  }
  if (status === "done") {
    return {
      next: latestSaid(input.reports) || "Finished. Nothing for you to do.",
      line: "finished",
    };
  }
  if (status === "stopped") {
    return { next: "This task was stopped.", line: "stopped" };
  }
  return workingNext(input, openReview);
};

/** The task's card, from its data. */
export const buildTaskCard = (input: TaskCardInput): TaskCardView => {
  const openReview = openReviewIssues(input.reports);
  const status = cardStatus(input, openReview);
  const { next, line, action } = nextStep(input, status, openReview);
  const reconnecting = status === "needs-you" && signInNext(input) !== null;
  return {
    key: input.key,
    title: clip(input.title, TITLE_MAX),
    status,
    statusLabel: CARD_STATUS_LABEL[status],
    done: doneBullets(input),
    files: input.files.slice(0, RESULT_FILES_MAX),
    teams: [...input.teams],
    members: [...input.members],
    starters: status === "ready" ? startersOf(input.teams) : [],
    steps:
      status === "needs-you" && !reconnecting && input.status !== "failed"
        ? askSteps(input.ask)
        : [],
    next,
    line: line.slice(0, LINE_MAX),
    openReview,
    ...(action ? { action } : {}),
  };
};

// ---- The chat's back-report line ---------------------------------------------------

/** The one short line a task posts into its chat when it changes (no reports). */
export const cardChatLine = (card: TaskCardView, link: string): string => {
  const head = `${link} ${card.title}`;
  switch (card.status) {
    case "ready": {
      if (card.starters.length > 0) {
        return `${head}: ${card.line}.`;
      }
      const [file] = card.files;
      return file
        ? `${head}: ${file.name} is ready to open.`
        : `${head} is ready for you.`;
    }
    case "done":
      return `${head} is finished.`;
    case "needs-you":
      return `${head} ${card.line}.`;
    case "stopped":
      return `${head} was stopped.`;
    default:
      return `${head}: ${card.line}.`;
  }
};

// ---- "Where are we?" ---------------------------------------------------------------

export interface OverviewView {
  /** "2 tasks: 1 needs you, 1 is ready to open." */
  headline: string;
  lines: { key: string; status: CardStatus; text: string }[];
}

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const agentCount = (card: TaskCardView): string => {
  const helpers = card.members.filter((member) => !member.isLead).length;
  return helpers > 0 ? ` (${plural(helpers, "agent")})` : "";
};

const HEADLINE_PARTS: readonly [CardStatus, string, string][] = [
  ["needs-you", "needs you", "need you"],
  ["ready", "is ready for you", "are ready for you"],
  ["working", "is in progress", "are in progress"],
  ["done", "is done", "are done"],
];

/**
 * "Where are we?": every task of the chat in one line each, needs-you first,
 * built from the cards (deterministic, no model).
 */
export const buildOverview = (cards: readonly TaskCardView[]): OverviewView => {
  const order: Record<CardStatus, number> = {
    "needs-you": 0,
    ready: 1,
    working: 2,
    done: 3,
    stopped: 4,
  };
  const sorted = [...cards].sort((a, b) => order[a.status] - order[b.status]);
  const parts = HEADLINE_PARTS.flatMap(([status, one, many]) => {
    const count = cards.filter((card) => card.status === status).length;
    if (count === 0) {
      return [];
    }
    return [`${count} ${count === 1 ? one : many}`];
  });
  const headline =
    cards.length === 0
      ? "Nothing is running yet."
      : `${plural(cards.length, "task")}: ${parts.join(", ")}.`;
  return {
    headline,
    lines: sorted.map((card) => ({
      key: card.key,
      status: card.status,
      text: `${card.title}${agentCount(card)}: ${card.line}.`,
    })),
  };
};
