/**
 * The scripted model for home-clarity.ts: a phone and computer shop owner's
 * Home chat, the one that used to fill up with worker reports and setup
 * questions.
 * - The chat (create_task offered): on SHOP_ASK it starts two tasks in one
 *   turn, the marketing plan and the shop tracker, then says so in two lines.
 * - The marketing task (MARKETING_MARK): it first tries to ask the owner
 *   about a missing tool (Handoff refuses: setup is its job), then asks the
 *   one real question and waits.
 * - The tracker task (TRACKER_MARK, no folder: a research task): delegates
 *   with PRESENT-FILES so the worker hands over files, then posts a raw,
 *   technical answer in the task (cell refs, a formula, a command) and the
 *   backend closes it. None of that may reach Home.
 * No real model is involved.
 */
import type { ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  messageText,
  serveChatCompletions,
  stepName,
  stepResponse,
  textJson,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

export const SHOP_ASK =
  "I sell computers and phones in Algiers and do repairs. Make me a marketing team and get it started, and something to track sales and repairs";
export const MARKETING_MARK = "HC-MARKETING:";
export const TRACKER_MARK = "HC-TRACKER:";
export const MARKETING_TITLE = "Marketing team for the shop";
export const TRACKER_TITLE = "Sales and repairs tracker";
export const CHAT_REPLY =
  "On it: your marketing team and a tracker. Their cards below show where each one stands.";
export const TEAM_NAME = "Marketing";
/** The team's agents, what each does and the first job each offers. */
export const TEAM_AGENTS = [
  {
    name: "Post writer",
    purpose: "Writes this week's posts for Facebook and Instagram.",
    firstJob: "Write this week's posts for Facebook and Instagram",
  },
  {
    name: "Designer",
    purpose: "Makes a logo for the shop.",
    firstJob: "Make a logo for the shop",
  },
];
export const FIRST_JOBS = TEAM_AGENTS.map((agent) => agent.firstJob);
export const TEAM_LINE =
  "Your Marketing team is ready: a post writer and a designer. Pick a first job on its card.";
/** Refused by Handoff: a setup problem is never the owner's question. */
export const INFRA_QUESTION =
  "A free tool the team needs, Bun, is missing on your computer. Should I have a worker install it?";
/** The task's raw answer: stays in the task, never in Home. */
export const RAW_ANSWER =
  "Ready: tracker beside the guides. Fixed Résumé!B20 SUMIFS so delivered repairs count; reran node dev/test.js, 14 checks pass.";
/** Words of the raw answer and the worker's report Home must never show. */
export const RAW_WORDS = [
  "Résumé!B20",
  "SUMIFS",
  "dev/test.js",
  "Bun",
  "Lead plus role agents",
];
export const CHAT_TITLE = "Riyadh Shop";

const TITLE_PROMPT_START = "You name chat conversations.";
const PRESENT_FILES_MARK = "PRESENT-FILES";

export const FIRST_JOB_REPLY =
  "On it: the post writer starts this week's posts.";

const lastUserText = (request: ChatRequest): string => {
  const last = request.messages.findLast((message) => message.role === "user");
  return last ? messageText(last) : "";
};

const chatScript = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  const created = all.filter((name) => name === "create_task").length;
  const last = lastUserText(request);
  if (FIRST_JOBS.some((job) => last.includes(job))) {
    return { text: FIRST_JOB_REPLY };
  }
  if (!conversationText(request.messages).includes(SHOP_ASK)) {
    return { text: "Hi! What can I do for your shop?" };
  }
  if (created === 0) {
    return toolCall("create_task", {
      title: MARKETING_TITLE,
      description: `${MARKETING_MARK} plan two weeks of posts for Riyadh Shop in Algiers, in Arabic and French.`,
    });
  }
  if (created === 1) {
    return toolCall("create_task", {
      title: TRACKER_TITLE,
      description: `${TRACKER_MARK} a simple tracker for sales, stock and repairs, with a short guide.`,
    });
  }
  if (turnTools(request.messages).includes("create_task")) {
    return { text: CHAT_REPLY };
  }
  return { text: "Both tasks are on it." };
};

/** Each workspace change the marketing lead files, in order (one approval each). */
const TEAM_CHANGES = [
  {
    tool: "orchestrators_create",
    input: {
      name: TEAM_NAME,
      charter:
        "Gets Riyadh Shop seen in Algiers: posts, images and the shop's pages, in Arabic and French.",
    },
  },
  ...TEAM_AGENTS.map((agent) => ({
    tool: "roles_create",
    input: {
      name: agent.name,
      orchestrator: TEAM_NAME,
      purpose: agent.purpose,
      firstJob: agent.firstJob,
      harness: "claude-code",
      model: "default",
    },
  })),
];

/**
 * "Make me a team": try a setup question (refused), then create the team
 * and its two agents (each change waits for the owner's OK), say so in one
 * line and stop. No plan, no calendar, no research.
 */
const marketingScript = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("request_human")) {
    return toolCall("request_human", {
      question: INFRA_QUESTION,
      forPerson: "A free tool the team needs is missing.",
      kind: "setup-problem",
      service: "Bun",
      account: "tool",
    });
  }
  if (turn.at(-1) === "handoff_call") {
    return toolCall("wait", { on: "person", reason: "your OK" });
  }
  const filed = all.filter((name) => name === "handoff_call").length;
  const change = TEAM_CHANGES[filed];
  if (change) {
    return toolCall("handoff_call", change);
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: TEAM_LINE });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

const trackerScript = (request: ChatRequest, role: string): Step => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role,
      summary: "Build the shop tracker",
      task: `Build a tracker for sales, stock and repairs with a short guide. ${PRESENT_FILES_MARK}: show what you made.`,
    });
  }
  if (turn.includes("delegate")) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${role}`,
      reason: `@${role}'s tracker`,
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: RAW_ANSWER });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

const nextCall = (request: ChatRequest, role: string): Step => {
  const available = new Set(request.tools?.map((tool) => tool.function.name));
  if (available.has("create_task")) {
    return chatScript(request);
  }
  const asked = conversationText(request.messages);
  if (asked.includes(MARKETING_MARK)) {
    return marketingScript(request);
  }
  if (asked.includes(TRACKER_MARK)) {
    return trackerScript(request, role);
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

export const startHomeClarityLlm = (options: {
  port: number;
  role: string;
}) => {
  const calls: string[] = [];
  const server = serveChatCompletions(options.port, (request, signal) => {
    const system = String(request.messages[0]?.content ?? "");
    if (system.startsWith(TITLE_PROMPT_START)) {
      calls.push("chat_title");
      return textJson(request, `"${CHAT_TITLE}"`);
    }
    const step = nextCall(request, options.role);
    calls.push(stepName(step));
    return stepResponse(request, step, signal);
  });
  return { calls, ...server };
};
