/**
 * A scripted stand-in for the orchestrator's model, for the desktop
 * end-to-end test (run.ts). It speaks the OpenAI chat-completions API the
 * orchestrator uses (LLM_GATEWAY_URL), streamed or not, and plays three
 * threads, told apart by what the person wrote:
 * - a hand-off: delegate to the fixer, wait for it, then post a message and
 *   wait on the person;
 * - "add the folder <folderPath>": add_folder with that path, then say so;
 * - "pick a folder": add_folder without a path (the dialog), say so, wait on
 *   the person, and once woken with "paste the folder's path" ask for it;
 * - "work on the folder called <directFolderName>": find_folder by name,
 *   add_folder with the path it found (a folder without git), delegate
 *   there, wait for the worker, then say it's done.
 * In a Home chat (create_task offered) it is the chat assistant:
 * - "hi": a plain-text reply, no task;
 * - "list the steps": a Markdown reply (a list, bold), streamed slowly in
 *   pieces, so the test can watch it stream and land;
 * - "add a HELLO.md to the folder called <chatFolderName>": create_task
 *   with that folder (found and added by the backend), then a plain-text
 *   reply. The task it starts (its brief carries CHAT_TASK_MARK) delegates,
 *   waits for the worker, says it's done and sets itself done, which posts
 *   the back-report line into the chat.
 * - "<STOP_ASK>": a long reply streamed slowly, word by word, so Stop can
 *   end it halfway (the stream ends when the request is aborted).
 * - "research how to build an orchestrator with agents": create_task with
 *   no folder. Its task (brief carries RESEARCH_MARK) delegates without a
 *   repository (a scratch session), waits for the worker's findings, posts
 *   the answer and waits: the backend closes the research task on its own
 *   and the findings go back to the chat.
 * It also draws avatars ("Generate" on a role): a request with a `mark`
 * JSON schema gets AVATAR_MARK back as text; and names chats: a request
 * with the chat-title system prompt (chatTitles.ts) gets CHAT_TITLE.
 * No real model is involved.
 */
import { LIGHTHOUSE } from "../../../packages/backend/tests/fixtures/marks.ts";

/** What "Generate" draws (a mark that passes every rule). */
export const AVATAR_MARK = LIGHTHOUSE;

interface ToolCall {
  function: { arguments: string; name: string };
  id: string;
  type: "function";
}

interface ChatMessage {
  content?: unknown;
  role: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

interface ChatRequest {
  messages: ChatMessage[];
  model: string;
  response_format?: { json_schema?: { name?: string } };
  stream?: boolean;
  tools?: { function: { name: string } }[];
}

export interface FakeLlmOptions {
  /** The plain folder the chat names for its task. */
  chatFolder: { name: string; path: string };
  /** The plain (non-git) folder the "work on the folder called" thread finds. */
  directFolder: { name: string; path: string };
  /** The path the "add the folder" thread names. */
  folderPath: string;
  port: number;
  /** The role slug the orchestrator delegates to. */
  role: string;
  /** The worker's brief. */
  task: string;
}

let callCounter = 0;

const toolCall = (name: string, args: Record<string, unknown>): ToolCall => {
  callCounter += 1;
  return {
    id: `call_e2e_${callCounter}`,
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
};

const calledTools = (messages: ChatMessage[]): string[] =>
  messages.flatMap((message) =>
    (message.tool_calls ?? []).map((call) => call.function.name)
  );

/** The tool calls since the last non-tool, non-assistant message (this turn). */
const turnTools = (messages: ChatMessage[]): string[] => {
  const turn: string[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) {
      break;
    }
    if (message.role !== "assistant" && message.role !== "tool") {
      break;
    }
    for (const call of message.tool_calls ?? []) {
      turn.unshift(call.function.name);
    }
  }
  return turn;
};

/** Everything people and wake-ups said (not the system prompt). */
const conversationText = (messages: ChatMessage[]): string =>
  messages
    .filter((message) => message.role === "user" || message.role === "tool")
    .map((message) =>
      typeof message.content === "string"
        ? message.content
        : JSON.stringify(message.content ?? "")
    )
    .join("\n");

export const PICK_FOLDER_ASK = "Pick a folder for me";
export const PICKER_OPEN_REPLY =
  "Opening the folder dialog on your computer: pick your project folder.";
export const PICKER_FALLBACK_REPLY =
  "The folder dialog can't open on this computer: type the folder's path here.";
export const FOLDER_ADDED_REPLY = "Added your folder to Handoff.";
export const DIRECT_FOLDER_ASK = "Work on the folder called";
export const DIRECT_DONE_REPLY = "Done: HELLO.md is in your folder.";
export const DIRECT_NOT_FOUND_REPLY = "find_folder didn't find the folder.";

/** How chatTitles.ts's TITLE_SYSTEM_PROMPT starts. */
const TITLE_PROMPT_START = "You name chat conversations.";
/** The title the fast model gives every chat. */
export const CHAT_TITLE = "Saying hello to Handoff";
export const CHAT_HI_REPLY = "Hi! I'm Handoff. What are we working on today?";
export const CHAT_TASK_ASK = "add a HELLO.md to the folder called";
export const CHAT_TASK_MARK = "Chat task:";
export const CHAT_TASK_TITLE = "Add HELLO.md to the chat folder";
export const CHAT_TASK_REPLY =
  "On it: I started a task that adds HELLO.md to that folder.";
export const CHAT_TASK_DONE = "HELLO.md is in your folder.";

export const STOP_ASK = "Tell me a very long story";
/** The first words of the slow reply (shown streaming before Stop). */
export const STOP_STORY_START = "Once upon a time";
/** The slow reply: STORY_WORDS words, one every STORY_WORD_MS. */
const STORY_WORDS = 400;
const STORY_WORD_MS = 60;
export const STOP_STORY_END = "and they all lived happily ever after.";
const story = (): string[] => [
  ...`${STOP_STORY_START}, there was a little robot`.split(" "),
  ...Array.from({ length: STORY_WORDS }, (_, index) => `word${index}`),
  ...STOP_STORY_END.split(" "),
];

/** How a slow reply streams: `words` per piece, `ms` between pieces. */
interface Pace {
  ms: number;
  words: number;
}
const STORY_PACE: Pace = { ms: STORY_WORD_MS, words: 1 };

/**
 * A step of the script: a tool call, a plain-text answer (ends a chat
 * turn), or one streamed slowly (`slow`, at its pace).
 */
type Step = ToolCall | { slow?: Pace; text: string };

const contentText = (message: ChatMessage): string =>
  typeof message.content === "string"
    ? message.content
    : JSON.stringify(message.content ?? "");

const EVENTS_HEADING = "New events:";

/**
 * This turn's events: the newest prompt's text after "New events:" (the
 * thread state in front of it repeats the chat's title, its first message).
 */
const lastUserText = (messages: ChatMessage[]): string => {
  const last = messages.findLast(
    (message) =>
      message.role === "user" && contentText(message).includes(EVENTS_HEADING)
  );
  if (!last) {
    return "";
  }
  const text = contentText(last);
  return text.slice(text.lastIndexOf(EVENTS_HEADING));
};

export const CHAT_LIST_ASK = "list the steps";
/** Streamed a few words at a time (CHAT_LIST_PIECE_MS apart). */
export const CHAT_LIST_REPLY =
  "Here are the steps:\n\n- **Open** the folder you want to work in\n- Describe the change in a sentence or two\n- Review what Handoff did and **merge** it\n\nThat is all it takes.";
const LIST_PACE: Pace = { ms: 120, words: 3 };

/** What the person wrote last (this turn's ask). */
const lastAsk = (messages: ChatMessage[]): string => {
  const last = messages.findLast((message) => message.role === "user");
  return typeof last?.content === "string"
    ? last.content
    : JSON.stringify(last?.content ?? "");
};
export const RESEARCH_ASK =
  "research how to build an orchestrator with its agents";
export const RESEARCH_MARK = "Research task:";
/** The finding the stub agent reports (stub-claude.mjs). */
export const RESEARCH_FINDING = "Lead plus role agents";
export const RESEARCH_TITLE = "Research orchestrators with agents";
export const RESEARCH_REPLY =
  "Started a research task on orchestrators with agents; I'll post what it finds.";
export const RESEARCH_ANSWER =
  "Answer: a lead orchestrator plans and delegates to role agents, then checks their reports.";

/** The Home chat: answer "hi" in text; start the folder task with create_task. */
const chatScript = (request: ChatRequest, options: FakeLlmOptions): Step => {
  const asked = conversationText(request.messages);
  const turn = turnTools(request.messages);
  if (lastUserText(request.messages).includes(STOP_ASK)) {
    return { slow: STORY_PACE, text: story().join(" ") };
  }
  const ask = lastAsk(request.messages);
  // The turn's input can carry earlier chat messages too: the folder ask wins.
  const listAsked = ask.includes(CHAT_LIST_ASK) && !ask.includes(CHAT_TASK_ASK);
  if (listAsked && turn.length === 0) {
    return { slow: LIST_PACE, text: CHAT_LIST_REPLY };
  }
  if (asked.includes(RESEARCH_ASK)) {
    if (!calledTools(request.messages).includes("create_task")) {
      // No folder: research needs none.
      return toolCall("create_task", {
        title: RESEARCH_TITLE,
        description: `${RESEARCH_MARK} the person asked to ${RESEARCH_ASK}. Find out and answer.`,
      });
    }
    return { text: RESEARCH_REPLY };
  }
  if (!asked.includes(CHAT_TASK_ASK)) {
    return { text: CHAT_HI_REPLY };
  }
  if (!calledTools(request.messages).includes("create_task")) {
    return toolCall("create_task", {
      title: CHAT_TASK_TITLE,
      description: `${CHAT_TASK_MARK} ${options.task}`,
      folder: options.chatFolder.name,
    });
  }
  if (turn.includes("create_task")) {
    return { text: CHAT_TASK_REPLY };
  }
  return { text: CHAT_HI_REPLY };
};

/** The task a chat started: delegate, wait, say done, set it done. */
const chatTaskScript = (
  request: ChatRequest,
  options: FakeLlmOptions
): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: options.role,
      summary: "Add HELLO.md to the folder",
      task: options.task,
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
    return toolCall("post_message", { text: CHAT_TASK_DONE });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

/**
 * The research task: delegate with no repository, wait for the findings,
 * answer, then wait (the backend closes it).
 */
const researchTaskScript = (
  request: ChatRequest,
  options: FakeLlmOptions
): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: options.role,
      summary: "Research orchestrators with agents",
      task: "Research how an orchestrator with role agents is built and report the findings.",
    });
  }
  if (turn.includes("delegate")) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${options.role}`,
      reason: `@${options.role}'s findings`,
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: RESEARCH_ANSWER });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

/** "add the folder <path>": add it, then say so. */
const addFolderScript = (
  request: ChatRequest,
  options: FakeLlmOptions
): ToolCall => {
  const turn = turnTools(request.messages);
  if (!calledTools(request.messages).includes("add_folder")) {
    return toolCall("add_folder", { path: options.folderPath });
  }
  if (turn.includes("add_folder") && !turn.includes("post_message")) {
    return toolCall("post_message", { text: FOLDER_ADDED_REPLY });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

/** "pick a folder": open the dialog; with none, ask for the path. */
const pickFolderScript = (request: ChatRequest): ToolCall => {
  const turn = turnTools(request.messages);
  const text = conversationText(request.messages);
  if (!calledTools(request.messages).includes("add_folder")) {
    return toolCall("add_folder", {});
  }
  if (turn.includes("add_folder") && !turn.includes("post_message")) {
    return toolCall("post_message", { text: PICKER_OPEN_REPLY });
  }
  if (
    text.includes("paste the folder's path") &&
    !turn.includes("post_message") &&
    !turn.includes("add_folder")
  ) {
    return toolCall("post_message", { text: PICKER_FALLBACK_REPLY });
  }
  return toolCall("wait", { on: "person", reason: "the folder" });
};

/**
 * "work on the folder called <name>": find it, add the path find_folder
 * answered, delegate there, wait for the worker, say it's done.
 */
const directFolderScript = (
  request: ChatRequest,
  options: FakeLlmOptions
): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  const { name, path } = options.directFolder;
  if (!all.includes("find_folder")) {
    return toolCall("find_folder", { query: name });
  }
  if (!all.includes("add_folder")) {
    // Only the path find_folder answered (JSON-escaped in the tool result).
    // The runtime answers paths with forward slashes (C:/Users/me/app on
    // Windows), so that's the form to look for and to add.
    const answered = path.replaceAll("\\", "/");
    const text = conversationText(request.messages);
    return text.includes(JSON.stringify(answered).slice(1, -1))
      ? toolCall("add_folder", { path: answered })
      : toolCall("post_message", {
          text: `${DIRECT_NOT_FOUND_REPLY} Wanted ${answered}; got: ${text.slice(-600)}`,
        });
  }
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: options.role,
      summary: "Add HELLO.md to the folder",
      task: options.task,
      repository: `local/${name}`,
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
    return toolCall("post_message", { text: DIRECT_DONE_REPLY });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

/** The script: what the orchestrator does next. */
const nextCall = (request: ChatRequest, options: FakeLlmOptions): Step => {
  const asked = conversationText(request.messages);
  const available = new Set(request.tools?.map((tool) => tool.function.name));
  if (available.has("create_task")) {
    return chatScript(request, options);
  }
  if (asked.includes(RESEARCH_MARK)) {
    return researchTaskScript(request, options);
  }
  if (asked.includes(CHAT_TASK_MARK)) {
    return chatTaskScript(request, options);
  }
  if (asked.includes(DIRECT_FOLDER_ASK)) {
    return directFolderScript(request, options);
  }
  if (asked.includes(PICK_FOLDER_ASK)) {
    return pickFolderScript(request);
  }
  if (asked.includes(options.folderPath)) {
    return addFolderScript(request, options);
  }
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate") && available.has("delegate")) {
    return toolCall("delegate", {
      role: options.role,
      summary: "Add HELLO.md with a greeting",
      task: options.task,
    });
  }
  if (turn.includes("delegate")) {
    return toolCall("wait", {
      on: "worker",
      agent: `@${options.role}`,
      reason: `@${options.role} to report`,
    });
  }
  if (!turn.includes("post_message") && available.has("post_message")) {
    return toolCall("post_message", {
      text: "Done: the fixer added HELLO.md to the repository.",
    });
  }
  return toolCall("wait", { on: "person", reason: "your review" });
};

const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };

const textJson = (request: ChatRequest, text: string): Response =>
  Response.json({
    id: `chatcmpl-e2e-${callCounter}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: { role: "assistant", content: text },
      },
    ],
    usage,
  });

const textStream = (request: ChatRequest, text: string): Response => {
  const base = {
    id: `chatcmpl-e2e-${callCounter}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
  };
  const chunks = [
    {
      ...base,
      choices: [{ index: 0, delta: { role: "assistant", content: text } }],
    },
    {
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      usage,
    },
  ];
  const body = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

const AFTER_SPACE = /(?<=\s)/u;

/**
 * `text` streamed a few words at a time, like a real model writes (`pace`);
 * stops when the caller aborts the request (Stop).
 */
const slowTextStream = (
  request: ChatRequest,
  text: string,
  pace: Pace,
  signal: AbortSignal
): Response => {
  const base = {
    id: `chatcmpl-e2e-${callCounter}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
  };
  const words = text.split(AFTER_SPACE);
  const pieces: string[] = [];
  for (let at = 0; at < words.length; at += pace.words) {
    pieces.push(words.slice(at, at + pace.words).join(""));
  }
  const encoder = new TextEncoder();
  const line = (chunk: unknown) =>
    encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let sent = 0;
      const tick = () => {
        if (signal.aborted) {
          return;
        }
        if (sent >= pieces.length) {
          controller.enqueue(
            line({
              ...base,
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              usage,
            })
          );
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
          return;
        }
        const content = pieces[sent] ?? "";
        sent += 1;
        controller.enqueue(
          line({ ...base, choices: [{ index: 0, delta: { content } }] })
        );
        timer = setTimeout(tick, pace.ms);
      };
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      });
      tick();
    },
    cancel() {
      clearTimeout(timer);
    },
  });
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

const jsonResponse = (request: ChatRequest, call: ToolCall): Response =>
  Response.json({
    id: `chatcmpl-e2e-${callCounter}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
    choices: [
      {
        index: 0,
        finish_reason: "tool_calls",
        message: { role: "assistant", content: null, tool_calls: [call] },
      },
    ],
    usage,
  });

const streamResponse = (request: ChatRequest, call: ToolCall): Response => {
  const base = {
    id: `chatcmpl-e2e-${callCounter}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
  };
  const chunks = [
    {
      ...base,
      choices: [{ index: 0, delta: { role: "assistant", content: null } }],
    },
    {
      ...base,
      choices: [
        {
          index: 0,
          delta: { tool_calls: [{ index: 0, ...call }] },
        },
      ],
    },
    {
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      usage,
    },
  ];
  const body = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

export const startFakeLlm = (options: FakeLlmOptions) => {
  const calls: string[] = [];
  // biome-ignore lint/correctness/noUndeclaredVariables: runs under Bun.
  const server = Bun.serve({
    port: options.port,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/models")) {
        return Response.json({ object: "list", data: [] });
      }
      if (!url.pathname.endsWith("/chat/completions")) {
        return new Response("not found", { status: 404 });
      }
      const request = (await req.json()) as ChatRequest;
      if (request.response_format?.json_schema?.name === "mark") {
        calls.push("draw_mark");
        return Response.json({
          id: "chatcmpl-e2e-mark",
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: request.model,
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify(AVATAR_MARK),
              },
            },
          ],
          usage,
        });
      }
      if (
        String(request.messages[0]?.content ?? "").startsWith(
          TITLE_PROMPT_START
        )
      ) {
        calls.push("chat_title");
        return textJson(request, `"${CHAT_TITLE}."`);
      }
      const call = nextCall(request, options);
      if ("text" in call) {
        calls.push("text");
        if (call.slow && request.stream) {
          return slowTextStream(request, call.text, call.slow, req.signal);
        }
        return request.stream
          ? textStream(request, call.text)
          : textJson(request, call.text);
      }
      calls.push(call.function.name);
      return request.stream
        ? streamResponse(request, call)
        : jsonResponse(request, call);
    },
  });
  return {
    calls,
    url: `http://127.0.0.1:${server.port}/v1`,
    stop: () => server.stop(true),
  };
};
