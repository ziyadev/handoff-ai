/**
 * The scripted orchestrator model of the persona journeys (personas.ts):
 * real people using the Home chat in odd ways. It records every request
 * (the system prompt, the tools offered, what the person said) so the test
 * can check what the model was told, and plays:
 * - In a chat (create_task offered): any message gets
 *   `Got it (#<n>): <the start of the latest message>`, so the test sees
 *   what arrived (Arabic, emoji, a long paste) and that nothing was lost.
 *   `do everything` starts EVERYTHING_TASKS slow tasks, then says so.
 * - In a task whose brief carries ASK_MARK: request_human with
 *   ASK_QUESTION, wait on the person; a reply that is itself a question
 *   gets ASK_AGAIN (asked once more), any other reply ends the task with
 *   ASK_DONE.
 * - In a task whose brief carries TASK_MARK: delegate, wait for the
 *   worker, say it's done, set the task done.
 * - Chat titles get the first words of the message.
 * No real model is involved.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChatMessage, ChatRequest, Step } from "./lib/openai-fake.ts";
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

export const EVERYTHING_ASK = "do everything";
export const EVERYTHING_TASKS = 3;
/** How long each "do everything" worker works (so Stop finds it running). */
export const EVERYTHING_WORKER_MS = 90_000;
export const TASK_MARK = "PERSONA-TASK";
export const ASK_MARK = "PERSONA-ASK";
export const ASK_QUESTION = "Which colours should the scarves come in?";
export const ASK_AGAIN = "Good question! Pick the colours you knit most.";
export const ASK_DONE = "Thanks, I listed the scarves in those colours.";
/** What a chat message gets back: its number in the chat and its start. */
export const gotIt = (count: number, start: string): string =>
  `Got it (#${count}): ${start}`;
export const everythingReply = `Started ${EVERYTHING_TASKS} tasks for you.`;
/** How much of the latest message the reply quotes. */
export const QUOTE_CHARS = 40;

const TITLE_PROMPT_START = "You name chat conversations.";
const TITLE_WORDS = 4;
const RAW_CLIP = 600;
/** PERSONAS_LLM_DUMP: the first chat requests, whole, to debug the script. */
const DUMP_MAX = 6;
const WHITESPACE = /\s+/gu;
const SPACES = /\s+/u;

/** One request the model got, as the test reads it back. */
export interface SeenRequest {
  kind: "chat" | "task" | "title" | "other";
  /** The latest thing a person said. */
  lastPerson: string;
  /** The request's user messages, clipped (to debug the script). */
  raw: string[];
  system: string;
  tools: string[];
}

const EVENTS_HEADING = "New events:";
const EVENTS_END = "\n\nDecide what to do next";
/** An event line of a turn's message ("- [human-message, just now] Fatima (@fatima): hi"). */
const EVENT_LINE = /^- \[(?<kind>[\w-]+), [^\]]*\] (?<text>[\s\S]*)$/u;
const EVENT_SPLIT = /\n(?=- \[)/u;
/** "Fatima started a chat: " or "Fatima (@fatima): " before what was said. */
const SPEAKER = /^[^:\n]{1,60}?(?: started a chat| \(@[\w.-]+\)):\s*/u;
/** A person's line in the state's "Recent timeline" ("[just now] @fatima: hi"). */
const PERSON_TIMELINE_LINE = /^\[[^\]\n]+\] @(?!handoff\b)[\w.-]+: /gmu;

/** A message's text: a string, or its text parts joined (cached prompts). */
export const textOf = (message: ChatMessage): string => {
  if (!Array.isArray(message.content)) {
    return messageText(message);
  }
  return (message.content as { text?: unknown }[])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
};

/** The latest user message: the turn's state with its new events. */
export const lastUserText = (messages: ChatMessage[]): string =>
  textOf(
    messages.findLast((message) => message.role === "user") ?? { role: "user" }
  );

const PERSON_EVENT_KINDS = new Set(["human-message", "thread-created"]);

/** What people said in this turn's new events (formatEvents), in order. */
export const peopleSaid = (messages: ChatMessage[]): string[] => {
  const text = lastUserText(messages);
  const at = text.lastIndexOf(EVENTS_HEADING);
  if (at === -1) {
    return [];
  }
  const body =
    text.slice(at + EVENTS_HEADING.length).split(EVENTS_END)[0] ?? "";
  return body
    .split(EVENT_SPLIT)
    .map((line) => EVENT_LINE.exec(line.trim())?.groups)
    .filter((groups) => groups && PERSON_EVENT_KINDS.has(groups.kind ?? ""))
    .map((groups) => (groups?.text ?? "").trim().replace(SPEAKER, ""));
};

/** How many messages people wrote in this thread (its timeline). */
export const peopleMessageCount = (messages: ChatMessage[]): number =>
  lastUserText(messages).match(PERSON_TIMELINE_LINE)?.length ?? 0;

/** The latest thing a person said this turn ("" when nobody did). */
const latestWords = (messages: ChatMessage[]): string =>
  peopleSaid(messages).at(-1) ?? "";

const quote = (text: string): string =>
  text.replace(WHITESPACE, " ").trim().slice(0, QUOTE_CHARS);

const everythingStep = (request: ChatRequest): Step => {
  const started = calledTools(request.messages).filter(
    (name) => name === "create_task"
  ).length;
  if (started >= EVERYTHING_TASKS) {
    return { text: everythingReply };
  }
  const number = started + 1;
  return toolCall("create_task", {
    title: `Everything part ${number}`,
    description: `${TASK_MARK} everything-${number}: STRESS-SLOW:${EVERYTHING_WORKER_MS} write STRESS-FILE:everything-${number}.txt and report.`,
  });
};

/** "stop" (alone, or "stop everything", "stop it"). */
const STOP_WORDS = /^stop\b/iu;
const TASK_REF = /HND-\d+/gu;
export const stoppedReply = "Stopped them.";

/** The refs create_task returned in this chat (its tool results). */
const startedRefs = (request: ChatRequest): string[] => {
  const ids = new Set(
    request.messages.flatMap((message) =>
      (message.tool_calls ?? [])
        .filter((call) => call.function.name === "create_task")
        .map((call) => call.id)
    )
  );
  const refs = request.messages
    .filter(
      (message) =>
        message.role === "tool" && ids.has(message.tool_call_id ?? "")
    )
    .flatMap((message) => messageText(message).match(TASK_REF) ?? []);
  return [...new Set(refs)];
};

/** "stop": stop_task for every task this chat started, then say so. */
const stopStep = (request: ChatRequest): Step => {
  const stopped = new Set(
    request.messages.flatMap((message) =>
      (message.tool_calls ?? [])
        .filter((call) => call.function.name === "stop_task")
        .map(
          (call) =>
            (JSON.parse(call.function.arguments) as { task: string }).task
        )
    )
  );
  const next = startedRefs(request).find((ref) => !stopped.has(ref));
  return next ? toolCall("stop_task", { task: next }) : { text: stoppedReply };
};

/** Chat turns the model got with no new event in them. */
export const emptyTurns = { count: 0 };

const chatStep = (request: ChatRequest, counts: Map<string, number>): Step => {
  const said = peopleSaid(request.messages);
  const latest = latestWords(request.messages);
  const turn = turnTools(request.messages);
  if (said.length === 0) {
    // A turn with nothing new from anyone: count it, answer nothing.
    emptyTurns.count += 1;
    return toolCall("wait", { on: "person", reason: "your next message" });
  }
  if (latest.toLowerCase().includes(EVERYTHING_ASK)) {
    return everythingStep(request);
  }
  if (STOP_WORDS.test(latest) || turn.includes("stop_task")) {
    return stopStep(request);
  }
  if (latest.includes(ASK_MARK) && !turn.includes("create_task")) {
    return toolCall("create_task", {
      title: "Scarf listing",
      description: `${ASK_MARK}: list the knitted scarves for sale; ask the person which colours first.`,
    });
  }
  if (turn.includes("create_task")) {
    return { text: "I started a task for that." };
  }
  const key = said[0] ?? "";
  const count = (counts.get(key) ?? 0) + 1;
  counts.set(key, count);
  return { text: gotIt(peopleMessageCount(request.messages), quote(latest)) };
};

/** A wake that says the delegated worker ended (orchestratorPrompt.ts). */
const WORKER_ENDED = /\[worker-(?:finished|failed|stopped)\b/u;

const taskStep = (request: ChatRequest, role: string): Step => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  const asked = conversationText(request.messages);
  if (!all.includes("delegate")) {
    const brief = asked.slice(asked.indexOf(TASK_MARK)).split("\n")[0] ?? "";
    return toolCall("delegate", { role, summary: "Persona task", task: brief });
  }
  if (turn.includes("delegate") || !WORKER_ENDED.test(asked)) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${role}`,
      reason: `@${role} to report`,
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: "Done." });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

const askStep = (request: ChatRequest): Step => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  const asks = all.filter((name) => name === "request_human").length;
  if (asks === 0) {
    return toolCall("request_human", {
      question: ASK_QUESTION,
      forPerson: ASK_QUESTION,
      kind: "question",
    });
  }
  if (turn.includes("request_human")) {
    return toolCall("wait", { on: "person", reason: "your answer" });
  }
  const reply = peopleSaid(request.messages).at(-1) ?? "";
  if (reply.trim().endsWith("?") && asks < 2) {
    return toolCall("request_human", {
      question: ASK_AGAIN,
      forPerson: ASK_AGAIN,
      kind: "question",
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: ASK_DONE });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

export const startPersonasLlm = (options: { port: number; role: string }) => {
  const seen: SeenRequest[] = [];
  const calls: string[] = [];
  const counts = new Map<string, number>();
  const server = serveChatCompletions(options.port, (request, signal) => {
    const system = textOf(request.messages[0] ?? { role: "system" });
    const tools = request.tools?.map((tool) => tool.function.name) ?? [];
    const lastPerson = latestWords(request.messages);
    const raw = request.messages
      .filter((message) => message.role === "user")
      .map((message) => textOf(message).slice(0, RAW_CLIP));
    if (system.startsWith(TITLE_PROMPT_START)) {
      const message = lastUserText(request.messages).trim();
      seen.push({ kind: "title", system, tools, lastPerson: message, raw });
      const words = message.split(SPACES).slice(0, TITLE_WORDS).join(" ");
      return textJson(request, words);
    }
    const asked = conversationText(request.messages);
    let step: Step;
    let kind: SeenRequest["kind"] = "other";
    if (tools.includes("create_task")) {
      kind = "chat";
      step = chatStep(request, counts);
    } else if (asked.includes(ASK_MARK)) {
      kind = "task";
      step = askStep(request);
    } else if (asked.includes(TASK_MARK)) {
      kind = "task";
      step = taskStep(request, options.role);
    } else {
      step = toolCall("wait", { on: "person", reason: "your next ask" });
    }
    seen.push({ kind, system, tools, lastPerson, raw });
    const dump = process.env.PERSONAS_LLM_DUMP;
    if (dump && kind === "chat" && seen.length < DUMP_MAX) {
      writeFileSync(
        join(dump, `request-${seen.length}.json`),
        JSON.stringify(request, null, 2)
      );
    }
    calls.push(`${kind} ${stepName(step)}`);
    return stepResponse(request, step, signal);
  });
  return { calls, seen, ...server };
};
