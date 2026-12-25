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
 * - "add a HELLO.md to the folder called <chatFolderName>": create_task
 *   with that folder (found and added by the backend), then a plain-text
 *   reply. The task it starts (its brief carries CHAT_TASK_MARK) delegates,
 *   waits for the worker, says it's done and sets itself done, which posts
 *   the back-report line into the chat.
 * It also draws avatars ("Generate" on a role): a request with a `mark`
 * JSON schema gets AVATAR_MARK back as text.
 * No real model is involved.
 */
import { LIGHTHOUSE } from "../../../packages/backend/tests/fixtures/marks.ts";
import type { ChatRequest, Step, ToolCall } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  serveChatCompletions,
  stepName,
  stepResponse,
  toolCall,
  turnTools,
  usage,
} from "./lib/openai-fake.ts";

/** What "Generate" draws (a mark that passes every rule). */
export const AVATAR_MARK = LIGHTHOUSE;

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

export const PICK_FOLDER_ASK = "Pick a folder for me";
export const PICKER_OPEN_REPLY =
  "Opening the folder dialog on your computer: pick your project folder.";
export const PICKER_FALLBACK_REPLY =
  "The folder dialog can't open on this computer: type the folder's path here.";
export const FOLDER_ADDED_REPLY = "Added your folder to Handoff.";
export const DIRECT_FOLDER_ASK = "Work on the folder called";
export const DIRECT_DONE_REPLY = "Done: HELLO.md is in your folder.";
export const DIRECT_NOT_FOUND_REPLY = "find_folder didn't find the folder.";

export const CHAT_HI_REPLY = "Hi! I'm Handoff. What are we working on today?";
export const CHAT_TASK_ASK = "add a HELLO.md to the folder called";
export const CHAT_TASK_MARK = "Chat task:";
export const CHAT_TASK_TITLE = "Add HELLO.md to the chat folder";
export const CHAT_TASK_REPLY =
  "On it: I started a task that adds HELLO.md to that folder.";
export const CHAT_TASK_DONE = "HELLO.md is in your folder.";

/** The Home chat: answer "hi" in text; start the folder task with create_task. */
const chatScript = (request: ChatRequest, options: FakeLlmOptions): Step => {
  const asked = conversationText(request.messages);
  const turn = turnTools(request.messages);
  if (!asked.includes(CHAT_TASK_ASK)) {
    return { text: CHAT_HI_REPLY };
  }
  if (!calledTools(request.messages).includes("create_task")) {
    return toolCall("create_task", {
      title: CHAT_TASK_TITLE,
      brief: `${CHAT_TASK_MARK} ${options.task}`,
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
    const found = conversationText(request.messages).includes(
      JSON.stringify(path).slice(1, -1)
    );
    return found
      ? toolCall("add_folder", { path })
      : toolCall("post_message", { text: DIRECT_NOT_FOUND_REPLY });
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

export const startFakeLlm = (options: FakeLlmOptions) => {
  const calls: string[] = [];
  const server = serveChatCompletions(options.port, (request) => {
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
    const step = nextCall(request, options);
    calls.push(stepName(step));
    return stepResponse(request, step);
  });
  return { calls, ...server };
};
