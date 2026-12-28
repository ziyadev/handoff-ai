/**
 * The scripted orchestrator model for the company phase of the stress test
 * (stress-company.ts): a non-dev company where five orchestrators and their
 * twenty roles work many threads at once. Every message the test writes
 * carries a marker `⟦S:<id>⟧` (stress-llm.ts), and company work is marked
 * with CO_CHAT / CO_TASK so the main stress model hands it here.
 * - A chat (CO_CHAT): after a thinking pause, one streamed reply that
 *   acknowledges every message not acknowledged yet (`ACK ⟦S:<id>⟧`), so
 *   messages queued while a turn runs are each answered exactly once.
 * - A task (CO_TASK `<id> role=<slug> mode=<plain|ask|approve> work=<ms>`),
 *   worked by the orchestrator picked for it (a specialist, which reports;
 *   the lead then posts it's done once and closes it):
 *   `ask` first asks a person (request_human) and waits for `CO-ANSWER`;
 *   `approve` runs in Ask first mode, so delegate is refused until
 *   request_approval gets a yes. Then it delegates to the role (the worker
 *   works `work` ms in steps), waits for it, says it's done once and closes.
 * No real model is involved.
 */
import type { ChatMessage, ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  messageText,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";

export const CO_CHAT = "CO-CHAT";
export const CO_TASK = "CO-TASK";
export const CO_ANSWER = "CO-ANSWER";
/** How long a chat turn "thinks" before it streams (messages queue meanwhile). */
export const CHAT_THINK_MS = 2500;
/** Stub steps per worker run (STUB-TOOLS). */
const WORKER_STEPS = 4;

const MARKER = /⟦S:(?<id>[\w-]+)⟧/gu;
const TASK_LINE =
  /CO-TASK (?<id>[\w-]+) role=(?<role>[\w-]+) mode=(?<mode>\w+) work=(?<work>\d+)/u;
/** A wake that says the delegated worker ended (orchestratorPrompt.ts). */
const WORKER_ENDED = /\[worker-(?:finished|failed|stopped)\b/u;

export type TaskMode = "approve" | "ask" | "plain";

export const coTaskBrief = (
  id: string,
  role: string,
  mode: TaskMode,
  workMs: number
): string =>
  `${CO_TASK} ${id} role=${role} mode=${mode} work=${workMs} ⟦S:${id}⟧`;
export const coAckFor = (id: string): string => `ACK ⟦S:${id}⟧`;
export const coQuestion = (id: string): string =>
  `Which client is this for? ⟦S:${id}⟧`;
export const coAnswer = (id: string): string =>
  `${CO_ANSWER} ⟦S:${id}⟧ it's for the Acme account`;
export const coDoneText = (id: string): string => `Company task ${id} done.`;
/** A specialist's report summary for the lead. */
const specialistDone = (id: string): string => `Specialist finished ${id}.`;

/** Every message's text, the system prompt included. */
const everything = (request: ChatRequest): string =>
  request.messages.map(messageText).join("\n");

const markersIn = (text: string): string[] =>
  [...text.matchAll(MARKER)].map((match) => match.groups?.id ?? "");

/** Results of the conversation's tool calls, by call id. */
const resultsById = (messages: ChatMessage[]): Map<string, string> => {
  const results = new Map<string, string>();
  for (const message of messages) {
    if (message.role === "tool" && message.tool_call_id) {
      results.set(message.tool_call_id, messageText(message));
    }
  }
  return results;
};

/** Whether a call to `name` got an answer matching `ok`. */
const callSucceeded = (
  messages: ChatMessage[],
  name: string,
  ok: (result: string) => boolean
): boolean => {
  const results = resultsById(messages);
  return messages.some((message) =>
    (message.tool_calls ?? []).some((call) => {
      const result = results.get(call.id);
      return call.function.name === name && result !== undefined && ok(result);
    })
  );
};

/** A started worker: delegate's answer names the agent (orchestratorTools.ts). */
const DELEGATED = /"agent":\s*"@/u;
const DELEGATE_NEEDS_APPROVAL = /request_approval|approval is still pending/u;

const chatStep = (request: ChatRequest): Step => {
  const people = request.messages
    .filter((message) => message.role === "user")
    .map(messageText)
    .join("\n");
  const answered = new Set(
    request.messages
      .filter((message) => message.role === "assistant")
      .flatMap((message) => markersIn(messageText(message)))
  );
  const open = [...new Set(markersIn(people))].filter(
    (id) => !answered.has(id)
  );
  if (open.length === 0) {
    return toolCall("wait", { on: "person", reason: "your next message" });
  }
  return {
    slow: { ms: 120, words: 2 },
    text: open.map(coAckFor).join(" "),
  };
};

const workerBrief = (id: string, work: number): string =>
  `CO-WORK ${id}: STRESS-FILE:${id}.txt STRESS-SLOW:${work} STUB-TOOLS:${WORKER_STEPS}`;

const askStep = (request: ChatRequest, id: string): Step | undefined => {
  const asked = conversationText(request.messages);
  if (!calledTools(request.messages).includes("request_human")) {
    return toolCall("request_human", {
      question: coQuestion(id),
      forPerson: coQuestion(id),
      kind: "question",
    });
  }
  if (!asked.includes(CO_ANSWER)) {
    return toolCall("wait", { on: "person", reason: "the client's name" });
  }
};

const delegateStep = (
  request: ChatRequest,
  id: string,
  role: string,
  work: number
): Step | undefined => {
  const { messages } = request;
  if (callSucceeded(messages, "delegate", (text) => DELEGATED.test(text))) {
    return;
  }
  const turn = turnTools(messages);
  if (turn.includes("request_approval")) {
    return toolCall("wait", { on: "approval", reason: "a yes to start" });
  }
  const refusedThisTurn =
    turn.includes("delegate") &&
    callSucceeded(messages, "delegate", (text) =>
      DELEGATE_NEEDS_APPROVAL.test(text)
    );
  if (refusedThisTurn) {
    return toolCall("request_approval", {
      question: `Start the work on ${id}?`,
      detail: `@${role} does it once you say yes.`,
      purpose: { kind: "delegate" },
    });
  }
  if (turn.includes("delegate")) {
    // Refused for another reason: try again on the next wake.
    return toolCall("wait", { on: "timer", minutes: 1, reason: "retry" });
  }
  return toolCall("delegate", {
    role,
    summary: `Company task ${id}`,
    task: workerBrief(id, work),
  });
};

/** The lead, once the specialist it handed the task to reported it done. */
const closeStep = (request: ChatRequest, id: string): Step => {
  const all = calledTools(request.messages);
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: coDoneText(id) });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

const taskStep = (request: ChatRequest, tools: Set<string>): Step => {
  const asked = conversationText(request.messages);
  const match = TASK_LINE.exec(everything(request))?.groups;
  const id = match?.id ?? "?";
  const role = match?.role ?? "fixer";
  const mode = (match?.mode ?? "plain") as TaskMode;
  const work = Number(match?.work ?? 0);
  // A task opened with an orchestrator picked is that specialist's: it
  // works it and reports; the lead closes it on the report.
  const specialist = tools.has("report");
  if (!specialist && asked.includes(specialistDone(id))) {
    return closeStep(request, id);
  }
  if (mode === "ask") {
    const step = askStep(request, id);
    if (step) {
      return step;
    }
  }
  const delegating = delegateStep(request, id, role, work);
  if (delegating) {
    return delegating;
  }
  const turn = turnTools(request.messages);
  if (turn.includes("delegate") || !WORKER_ENDED.test(asked)) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${role}`,
      reason: `@${role} to report`,
    });
  }
  if (specialist) {
    // Reporting ends a specialist's turn: it never comes back here.
    return toolCall("report", {
      verdict: "clear",
      summary: specialistDone(id),
      findings: [],
      forPerson: specialistDone(id),
      kind: "done",
      ready: true,
    });
  }
  return closeStep(request, id);
};

const sleep = (ms: number) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

/**
 * The company model's step for `request`, or undefined when it isn't
 * company work. A chat thinks CHAT_THINK_MS first.
 */
export const companyStep = async (
  request: ChatRequest,
  tools: Set<string>
): Promise<Step | undefined> => {
  const asked = conversationText(request.messages);
  const isChat = tools.has("create_task");
  if (isChat && asked.includes(CO_CHAT)) {
    await sleep(CHAT_THINK_MS);
    return chatStep(request);
  }
  // A specialist has its hand-off in the system prompt, not the messages.
  if (!isChat && everything(request).includes(CO_TASK)) {
    return taskStep(request, tools);
  }
};
