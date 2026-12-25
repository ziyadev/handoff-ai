/**
 * The scripted orchestrator model of the desktop stress test (stress.ts).
 * Every message the test writes carries a marker `⟦S:<id>⟧`; a thread is
 * known by the first marker in it, and the model's calls are counted per
 * thread so the test can bound them (no ping-pong between a chat and its
 * tasks).
 * - In a chat (create_task offered): a message gets `ACK ⟦S:<id>⟧` for its
 *   latest marker. `STRESS-FANOUT` starts FANOUT_TASKS tasks with create_task
 *   (odd ones in the git folder, even ones in the plain folder), then says so.
 *   `STRESS-RESTART` starts one slow task. `STRESS-GONE` starts a task in a
 *   folder that was deleted and quotes create_task's answer.
 * - In a task (its brief carries `STRESS-TASK`): delegate the brief, wait for
 *   the worker, say it's done, set the task done.
 * - In a thread asking `STRESS-FIND <query>`: find_folder, then quote what it
 *   answered; how long the tool took is in `findTimings`.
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
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

export const FANOUT_TASKS = 5;
export const FANOUT_ASK = "STRESS-FANOUT";
export const RESTART_ASK = "STRESS-RESTART";
export const GONE_ASK = "STRESS-GONE";
export const FIND_ASK = "STRESS-FIND";
export const TASK_MARK = "STRESS-TASK";
/** How long the restart test's worker works (the host is killed meanwhile). */
export const SLOW_WORKER_MS = 25_000;

const MARKER = /⟦S:(?<id>[\w-]+)⟧/gu;
const FIND_QUERY = /STRESS-FIND «(?<query>[^»]+)»/u;
const TASK_NUMBER = /STRESS-TASK (?<id>[\w-]+)/u;

export interface StressLlmOptions {
  /** The git folder's path (create_task gets it as a path). */
  gitFolder: string;
  /** Where the deleted folder was (create_task gets its path). */
  goneFolder: string;
  /** The plain folder's name (create_task finds it by name). */
  plainFolderName: string;
  port: number;
  role: string;
}

/** `ACK ⟦S:<id>⟧`: what a chat message gets back. */
export const ackFor = (id: string): string => `ACK ⟦S:${id}⟧`;
export const fanoutReply = (id: string): string =>
  `Started ${FANOUT_TASKS} tasks ⟦S:${id}⟧`;
export const taskDoneText = (id: string): string => `Task ${id} finished.`;
export const findReply = (id: string, found: string): string =>
  `Find answer ⟦S:${id}⟧ ${found}`;
export const goneReply = (id: string, answer: string): string =>
  `Gone answer ⟦S:${id}⟧ ${answer}`;

const markers = (text: string): string[] =>
  [...text.matchAll(MARKER)].map((match) => match.groups?.id ?? "");

/** The thread's key: the first marker anyone wrote in it. */
const threadKeyOf = (request: ChatRequest): string => {
  const text = conversationText(request.messages);
  return markers(text)[0] ?? TASK_NUMBER.exec(text)?.groups?.id ?? "?";
};

/** The latest marker people wrote (the message to answer). */
const latestMarker = (request: ChatRequest): string => {
  const people = request.messages
    .filter((message) => message.role === "user")
    .map(messageText)
    .join("\n");
  return markers(people).at(-1) ?? "?";
};

/** The last tool result's text. */
const lastToolResult = (request: ChatRequest): string => {
  const tool = request.messages.findLast((message) => message.role === "tool");
  return tool ? messageText(tool) : "";
};

const countOf = (names: string[], name: string): number =>
  names.filter((value) => value === name).length;

const fanoutStep = (
  request: ChatRequest,
  options: StressLlmOptions,
  id: string
): Step => {
  const started = countOf(calledTools(request.messages), "create_task");
  if (started >= FANOUT_TASKS) {
    return { text: fanoutReply(id) };
  }
  const number = started + 1;
  const inGit = number % 2 === 1;
  return toolCall("create_task", {
    title: `Stress task ${number}`,
    description: `${TASK_MARK} ${id}-${number}: write STRESS-FILE:stress-${number}.txt and report.`,
    folder: inGit ? options.gitFolder : options.plainFolderName,
  });
};

/** Whether anything in the request (any role) already says `text`. */
const alreadySaid = (request: ChatRequest, text: string): boolean =>
  request.messages.some((message) => messageText(message).includes(text));

const chatStep = (request: ChatRequest, options: StressLlmOptions): Step => {
  const id = latestMarker(request);
  const asked = conversationText(request.messages);
  const turn = turnTools(request.messages);
  if (alreadySaid(request, ackFor(id)) && !asked.includes(FANOUT_ASK)) {
    // A retry of a turn that already answered ("do not repeat them").
    return toolCall("wait", { on: "person", reason: "your next message" });
  }
  if (asked.includes(FANOUT_ASK)) {
    return fanoutStep(request, options, id);
  }
  if (asked.includes(RESTART_ASK)) {
    if (!calledTools(request.messages).includes("create_task")) {
      return toolCall("create_task", {
        title: "Slow stress task",
        description: `${TASK_MARK} ${id}-slow: write STRESS-FILE:restart.txt after STRESS-SLOW:${SLOW_WORKER_MS} and report.`,
        folder: options.plainFolderName,
      });
    }
    return { text: ackFor(id) };
  }
  if (asked.includes(GONE_ASK) && turn.includes("create_task")) {
    return { text: goneReply(id, lastToolResult(request).slice(0, 300)) };
  }
  if (asked.includes(GONE_ASK)) {
    return toolCall("create_task", {
      title: "Task in a deleted folder",
      description: `${TASK_MARK} ${id}-gone: write STRESS-FILE:gone.txt and report.`,
      folder: options.goneFolder,
    });
  }
  return { text: ackFor(id) };
};

const taskStep = (request: ChatRequest, options: StressLlmOptions): Step => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  const asked = conversationText(request.messages);
  const id = TASK_NUMBER.exec(asked)?.groups?.id ?? "?";
  if (!all.includes("delegate")) {
    const brief = asked.slice(asked.indexOf(TASK_MARK)).split("\n")[0] ?? "";
    return toolCall("delegate", {
      role: options.role,
      summary: `Stress task ${id}`,
      task: brief,
    });
  }
  if (turn.includes("delegate")) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${options.role}`,
      reason: `@${options.role} to report`,
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: taskDoneText(id) });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

const findStep = (request: ChatRequest, id: string): Step => {
  const all = calledTools(request.messages);
  const query =
    FIND_QUERY.exec(conversationText(request.messages))?.groups?.query ?? "";
  if (!all.includes("find_folder")) {
    return toolCall("find_folder", { query });
  }
  if (!all.includes("post_message")) {
    const answer = lastToolResult(request).replace(/\s+/gu, " ").slice(0, 200);
    return toolCall("post_message", { text: findReply(id, answer) });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

export const startStressLlm = (options: StressLlmOptions) => {
  /** Every call, in order: `<thread key> <tool or text>`. */
  const calls: string[] = [];
  /** Calls per thread key. */
  const perThread = new Map<string, number>();
  /** find_folder: when the call went out, per thread. */
  const findSent = new Map<string, number>();
  /** find_folder: how long the tool took (ms), per thread. */
  const findTimings = new Map<string, number>();
  const server = serveChatCompletions(options.port, (request) => {
    const key = threadKeyOf(request);
    const asked = conversationText(request.messages);
    const sent = findSent.get(key);
    if (sent !== undefined && !findTimings.has(key)) {
      findTimings.set(key, Date.now() - sent);
    }
    const available = new Set(request.tools?.map((tool) => tool.function.name));
    let step: Step;
    if (available.has("create_task")) {
      step = chatStep(request, options);
    } else if (asked.includes(TASK_MARK)) {
      step = taskStep(request, options);
    } else if (asked.includes(FIND_ASK)) {
      step = findStep(request, key);
    } else {
      step = toolCall("wait", { on: "person", reason: "your next ask" });
    }
    if (stepName(step) === "find_folder") {
      findSent.set(key, Date.now());
    }
    calls.push(`${key} ${stepName(step)}`);
    perThread.set(key, (perThread.get(key) ?? 0) + 1);
    return stepResponse(request, step);
  });
  return { calls, findTimings, perThread, ...server };
};
