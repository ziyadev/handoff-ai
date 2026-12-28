import type { InfraFix } from "./infraIssues";
import { classifyInfraIssue } from "./infraIssues";
import type { PresentedFile } from "./presentedFileModel";
import type { YourStep } from "./userSummary";
import { plainLabel, plainText, yourSteps } from "./userSummary";

// The Home chat's task card (docs: the Home chat contract): one living card
// per task a chat started, built from the task's data, never from what a
// model wrote for the lead. It says, in plain words: where the task stands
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
const FIRST_WORD = /^(?<verb>[A-Za-z]+?(?:(?<=(?:s|sh|ch|x|z))es|s))\b/u;
const VERB_ENDING = /(?:(?<=(?:s|sh|ch|x|z))es|s)$/u;
const END_MARK = /[.!]$/u;
const CLAUSE_END = /[.;:(]|,\s|\s(?:so|then)\s/u;

/** A reviewer's (or any worker's) report card, for the status gate. */
export interface GateReport {
  at: number;
  authorKey: string;
  findings: readonly { detail?: string; severity: string; title: string }[];
  summary: string;
  verdict: "action-needed" | "blocked" | "clear";
}

export interface TaskCardInput {
  /** A pending approval's question, if any. */
  approval?: { question: string } | null;
  /** The open question for the person (request_human), if any. */
  ask?: { question: string } | null;
  /** The task needs a person (an escalation, an open ask). */
  attention?: string;
  files: readonly PresentedFile[];
  key: string;
  members: readonly CardMember[];
  /** Report cards, any order (the gate reads the latest per author). */
  reports: readonly GateReport[];
  /** The newest run is blocked on a sign-in: its error line (threadModel.blockedSignIn). */
  signIn?: string | null;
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

/** "Still NOT ready", "must fix", "blocking": a report that isn't a pass. */
const NOT_READY =
  /\bnot (?:yet )?ready\b|\bnot done\b|\bstill (?:broken|failing|wrong|missing|open)\b|\bmust (?:be )?fix|\bblock(?:ing|er)s?\b|\bissues? (?:stand|remain)/iu;

/**
 * The status gate: authors whose latest report is not a pass (verdict
 * action-needed or blocked, or a summary or finding that says it isn't
 * ready). A task with one is never "done" to the person: it stays Working
 * until that reviewer reports again with a pass.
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
    const said = [
      report.summary,
      ...report.findings.map((item) => `${item.title} ${item.detail ?? ""}`),
    ].join(" ");
    if (report.verdict !== "clear" || NOT_READY.test(said)) {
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

/** "What's done": the plan's finished items, latest DONE_MAX, plain. */
const doneBullets = (todos: TaskCardInput["todos"]): string[] =>
  todos
    .filter((todo) => todo.status === "done")
    .map((todo) => plainLabel(todo.title, BULLET_MAX))
    .filter(Boolean)
    .slice(-DONE_MAX);

/** The step being worked on, or the first one still ahead. */
const comingUp = (todos: TaskCardInput["todos"]): string => {
  const now =
    todos.find((todo) => todo.status === "in_progress") ??
    todos.find((todo) => todo.status === "pending");
  return now ? plainLabel(now.title, NEXT_MAX) : "";
};

const fileWord = (file: PresentedFile): string =>
  file.kind === "folder" ? "folder" : "file";

interface Next {
  action?: CardAction;
  line: string;
  next: string;
}

/**
 * A blocked sign-in (the run's typed auth failure) or an ask about one: the
 * same single Reconnect button.
 */
const signInNext = (input: TaskCardInput): Next | null => {
  const text = input.signIn ?? input.ask?.question;
  const fix: InfraFix | undefined = classifyInfraIssue(text)?.fix;
  if (!fix) {
    return null;
  }
  const what = fix.label.replace("Reconnect", "").trim() || "your account";
  return {
    next: `Your ${what} sign-in needs a refresh. Reconnect it and the work goes on.`,
    line: `needs you to reconnect ${what}`,
    action: { kind: "fix", label: fix.label, href: fix.href },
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
    const steps = yourSteps(input.ask.question);
    if (steps.length > 0) {
      const intro = plainText(
        input.ask.question.split("\n")[0] ?? "",
        NEXT_MAX,
        ""
      );
      return {
        next: intro || "A few steps only you can do:",
        line: `has ${steps.length === 1 ? "a step" : `${steps.length} steps`} for you`,
        action: { kind: "answer", label: "I've done these" },
      };
    }
    const question = plainText(
      input.ask.question,
      NEXT_MAX,
      "Your team has a question for you."
    );
    return {
      next: question,
      line: "has a question for you",
      action: { kind: "answer", label: "Answer" },
    };
  }
  if (input.approval) {
    return {
      next: plainText(
        input.approval.question,
        NEXT_MAX,
        "Your team wants your OK before going on."
      ),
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

/**
 * A first job from what an agent does: "Writes posts for Facebook and
 * Instagram." gives "Write posts for Facebook and Instagram".
 */
export const starterFrom = (purpose: string): string => {
  const plain = plainText(purpose, STARTER_MAX * 2, "");
  const clause = plain.split(CLAUSE_END)[0]?.trim() ?? "";
  const verb = FIRST_WORD.exec(clause)?.groups?.verb;
  const job = verb
    ? clause.replace(FIRST_WORD, verb.replace(VERB_ENDING, ""))
    : clause;
  const clipped =
    job.length > STARTER_MAX ? `${job.slice(0, STARTER_MAX - 1).trim()}…` : job;
  return clipped.replace(END_MARK, "");
};

/** The first jobs the task's new team offers (from its agents' purposes). */
const startersOf = (teams: readonly CardTeam[]): string[] => {
  const jobs = teams
    .flatMap((team) => team.agents ?? [])
    .map((agent) => starterFrom(agent.purpose))
    .filter((job) => job.length > 0);
  return [...new Set(jobs)].slice(0, STARTERS_MAX);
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
    next: "Ready for you to look at.",
    line: "ready for you to look at",
    action: { kind: "open-task", label: "Open" },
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
    return { next: "Finished. Nothing for you to do.", line: "finished" };
  }
  if (status === "stopped") {
    return { next: "This task was stopped.", line: "stopped" };
  }
  if (openReview.length > 0) {
    return {
      next: "A last check found something to fix. Your team is fixing it.",
      line: "fixing what the last check found",
    };
  }
  const step = comingUp(input.todos);
  if (input.status === "backlog") {
    return {
      next: "Saved for later. Nothing starts yet.",
      line: "saved for later",
    };
  }
  return step
    ? { next: `Now: ${step}`, line: `working on: ${step.toLowerCase()}` }
    : {
        next: "Your team is on it. Results show up here.",
        line: "getting started",
      };
};

/** The task's card, from its data. */
export const buildTaskCard = (input: TaskCardInput): TaskCardView => {
  const openReview = openReviewIssues(input.reports);
  const status = cardStatus(input, openReview);
  const { next, line, action } = nextStep(input, status, openReview);
  return {
    key: input.key,
    title: plainLabel(input.title, TITLE_MAX, input.title.slice(0, TITLE_MAX)),
    status,
    statusLabel: CARD_STATUS_LABEL[status],
    done: doneBullets(input.todos),
    files: input.files.slice(0, RESULT_FILES_MAX),
    teams: [...input.teams],
    members: [...input.members],
    starters: status === "ready" ? startersOf(input.teams) : [],
    steps:
      status === "needs-you" && input.ask ? yourSteps(input.ask.question) : [],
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
