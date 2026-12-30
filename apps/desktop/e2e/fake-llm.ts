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
 * - "<QUEUE_ASK>" (a task thread): delegate a slow task whose agent runs ten
 *   tool calls first (stub-claude.mjs STUB-TOOLS / STRESS-SLOW), so people
 *   can message its session mid-turn (session-queue.ts); wait, then say done.
 *   "<UPDATE_HOLD_ASK>" does the same with a task held until its cue, so an
 *   agent is working while "Restart to update" is pressed (update-ui.ts).
 * - "<TICKET_ASK>": create_task with status backlog (a ticket: a short
 *   title, the work only, the first task as related), then a one-line
 *   reply that links it.
 * - talking to someone else (an @mentioned orchestrator, an agent role the
 *   chat switched to): it answers as whoever its system prompt says it is
 *   ("Hi! I'm Research Lead."); "talk to the <role>" makes Handoff hand the
 *   chat over with switch_chat_to.
 * - "<SHOP_ASK>" (the shop owner's marketing team): request_human with a
 *   3-question form (SHOP_QUESTIONS) and an empty reply; once woken with the
 *   answers ("Q: … A: …" plus JSON) it says back what it heard
 *   (shopDoneReply), so the test sees the agent got them.
 * - "<FORM_TASK_ASK>" (a task thread): request_human with a 2-question form,
 *   wait on the person; once answered, post FORM_TASK_DONE and wait.
 * It also draws avatars ("Generate" on a role): a request with a `mark`
 * JSON schema gets AVATAR_MARK back as text; and names chats: a request
 * with the chat-title system prompt (chatTitles.ts) gets CHAT_TITLE.
 * A request for a Google CLI model goes to the runtime's own gateway
 * (`googleGateway`), which answers it with the stub `gemini` CLI.
 * No real model is involved.
 */
import { LIGHTHOUSE } from "../../../packages/backend/tests/fixtures/marks.ts";
import type {
  ChatMessage,
  ChatRequest,
  Pace,
  Step,
  ToolCall,
} from "./lib/openai-fake.ts";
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
  usage,
} from "./lib/openai-fake.ts";
import { failureFor } from "./model-failures.ts";

/** What "Generate" draws (a mark that passes every rule). */
export const AVATAR_MARK = LIGHTHOUSE;

export interface FakeLlmOptions {
  /** The plain folder the chat names for its task. */
  chatFolder: { name: string; path: string };
  /** The plain (non-git) folder the "work on the folder called" thread finds. */
  directFolder: { name: string; path: string };
  /** The path the "add the folder" thread names. */
  folderPath: string;
  /**
   * The runtime's own gateway: requests for a Google CLI model
   * (`google-gemini-cli/...`) go there, so the orchestrator really thinks
   * with the (stub) `gemini` CLI through google-cli-provider.ts.
   */
  googleGateway?: { secret: () => string; url: string };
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
/** A task for the Antigravity role whose Google sign-in expired (google.ts). */
export const GOOGLE_AUTH_ASK = "Make a poster image for the spring sale";
/** The lead's one line once the run is blocked on Google's sign-in. */
export const GOOGLE_AUTH_WAITING =
  "Waiting for Google to be reconnected; use the Reconnect button, no codes needed.";
/** What the lead says if the wake didn't carry the no-codes note. */
const GOOGLE_AUTH_NO_NOTE = "Blocked, but Handoff never said how to reconnect.";
/** The blocked-run wake's note (packages/backend/convex/runAs.ts). */
const SIGN_IN_WAKE_PHRASE = "Never ask anyone to paste a sign-in";
/**
 * A task that needs the person (home-truth.ts): the lead asks a yes/no
 * question with request_human (no choices: Handoff offers Approve /
 * Decline), waits, and once answered says it went ahead. "Marisol" is only
 * in the question, so search finds the task by what was said in it.
 */
export const NEEDS_YOU_ASK = "Draft this week's digest, check with me first";
export const NEEDS_YOU_QUESTION =
  "Should I send the weekly digest to Marisol now?";
export const NEEDS_YOU_DONE = "Sent the weekly digest, as you approved.";
export const DIRECT_DONE_REPLY = "Done: HELLO.md is in your folder.";
/**
 * In the direct folder's task: the stub agent (stub-claude.mjs) also makes a
 * PNG, an MP4 and a Markdown file and links them in its final reply.
 */
export const PRESENT_FILES_MARK = "PRESENT-FILES";
/** In the Home chat: Handoff links what the direct folder's agent made. */
export const SHOW_FILES_ASK = "show me what the agent made in";
/** Handoff's answer: the three files and the folder itself, by path. */
export const showFilesReply = (folder: string): string => {
  const slashes = folder.replaceAll("\\", "/");
  const fileUrl = `file://${slashes.startsWith("/") ? "" : "/"}${encodeURI(slashes)}`;
  return `Here's what it made: [the chart](${folder}/preview.png), ${folder}/clip.mp4, [the notes](${fileUrl}/notes.md) and [the whole folder](${folder}).`;
};
export const DIRECT_NOT_FOUND_REPLY = "find_folder didn't find the folder.";

/** How teamDraftModel.ts's DRAFT_SYSTEM_PROMPT starts. */
const DRAFT_PROMPT_START = "You design small teams of AI agents";
/** How teamDraftModel.ts's INSTRUCTIONS_SYSTEM_PROMPT starts. */
const INSTRUCTIONS_PROMPT_START = "You write instructions for one AI agent";
/** The team the fast model drafts for any description. */
export const DRAFTED_TEAM = {
  name: "Events",
  charter:
    "Plans company events end to end: venues, schedules and invitations. Asks a person before booking or paying for anything.",
  agents: [
    {
      name: "Venue scout",
      purpose: "Finds venues that fit the date, size and budget.",
      instructions:
        "Find three venues that fit the brief, with prices, capacity and a link for each. Never book or pay.",
      makesFiles: false,
    },
    {
      name: "Event planner",
      purpose: "Writes the plan, schedule and invitations.",
      instructions:
        "Write the event plan and run-of-show as documents, and draft the invitations. Don't send anything.",
      makesFiles: true,
    },
  ],
};
export const WRITTEN_INSTRUCTIONS =
  "You write our weekly newsletter from the week's news. Pick the five stories that matter most to our readers and explain each in two sentences. Deliver it as a document with a subject line. Never send it yourself.";

/** How chatTitles.ts's TITLE_SYSTEM_PROMPT starts. */
const TITLE_PROMPT_START = "You name chat conversations.";
/** The title the fast model gives every chat. */
export const CHAT_TITLE = "Saying hello to Handoff";
export const CHAT_HI_REPLY = "Hi! I'm Handoff. What are we working on today?";
/** What the stub `gemini` answers a chat with (stub-gemini.mjs). */
export const GEMINI_CHAT_REPLY = "Hi! Gemini here, thinking for Handoff today.";
/** The title the stub `gemini` gives a chat (stub-gemini.mjs). */
export const GEMINI_CHAT_TITLE = "Hello from Gemini";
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

const STORY_PACE: Pace = { ms: STORY_WORD_MS, words: 1 };

const EVENTS_HEADING = "New events:";

/**
 * This turn's events: the newest prompt's text after "New events:" (the
 * thread state in front of it repeats the chat's title, its first message).
 */
const lastUserText = (messages: ChatMessage[]): string => {
  const last = messages.findLast(
    (message) =>
      message.role === "user" && messageText(message).includes(EVENTS_HEADING)
  );
  if (!last) {
    return "";
  }
  const text = messageText(last);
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

/** A thread asking to look at a web page (e2e/browser-use.ts). */
export const BROWSER_ASK = "Check the spring menu on our website";
/** The worker's brief: stub-claude.mjs opens this URL with the browser. */
export const BROWSER_VISIT_MARK = "BROWSER-VISIT:";
export const BROWSER_REPLY =
  "Checked the spring menu on the website: it lists the new drinks.";
const PAGE_URL = /https?:\/\/127\.0\.0\.1:\d+\/\S*/u;

export const QUEUE_ASK = "Queue test: add QUEUE.md slowly";
/** The cue file (next to the stub CLI) that lets the queue task's turn end. */
export const QUEUE_RELEASE = "queue-release";
/** The queue task's brief: ten tool calls over ~20 s, held until the cue. */
export const QUEUE_TASK = `Add QUEUE.md. STUB-TOOLS:10 STRESS-SLOW:20000 STUB-HOLD:${QUEUE_RELEASE} STRESS-FILE:QUEUE.md`;
export const QUEUE_DONE_REPLY = "Done: QUEUE.md is in.";
/** run.ts's project folder (`my-project`), as delegate names it. */
const QUEUE_REPOSITORY = "local/my-project";

export const UPDATE_HOLD_ASK = "Update test: keep working on UPDATE.md";
/** The cue file that lets the update-test task's turn end (update-ui.ts). */
export const UPDATE_HOLD_RELEASE = "update-release";
const UPDATE_HOLD_TASK = `Add UPDATE.md. STUB-HOLD:${UPDATE_HOLD_RELEASE} STRESS-FILE:UPDATE.md`;
export const UPDATE_HOLD_DONE_REPLY = "Done: UPDATE.md is in.";

/**
 * approval-restart.ts: the fixer asks a person before publishing
 * (stub-claude.mjs STUB-APPROVAL); the host is killed while the yes is
 * pending. `…_HELD_ASK` keeps the fixer's turn open after it asked.
 */
export const APPROVAL_IDLE_ASK = "Approval test: publish the release notes";
export const APPROVAL_HELD_ASK = "Approval test, mid-turn: publish the notes";
/** The cue that would let the held fixer's turn end (never written). */
export const APPROVAL_HOLD = "approval-hold";
/** What the lead hears on Try again (approvalRestart.ts retryText). */
const APPROVAL_RETRY_EVENT = "pressed Try again";
export const APPROVAL_DONE_REPLY = "Done: APPROVED.md is published.";

/** An approval test thread: whether its fixer holds; undefined: not one. */
const approvalTest = (asked: string): boolean | undefined => {
  if (asked.includes(APPROVAL_HELD_ASK)) {
    return true;
  }
  return asked.includes(APPROVAL_IDLE_ASK) ? false : undefined;
};

/** An approval test thread: delegate, wait until the fixer is done, say so. */
const approvalScript = (
  request: ChatRequest,
  options: FakeLlmOptions,
  held: boolean
): ToolCall => {
  const all = calledTools(request.messages);
  const delegations = all.filter((name) => name === "delegate").length;
  // Try again on a request the app closed on: the step runs again.
  const retry =
    delegations === 1 &&
    conversationText(request.messages).includes(APPROVAL_RETRY_EVENT);
  if (delegations === 0 || retry) {
    return toolCall("delegate", {
      role: options.role,
      summary: "Publish APPROVED.md",
      task: `Publish APPROVED.md. STUB-APPROVAL${held ? ` STUB-HOLD:${APPROVAL_HOLD}` : ""}`,
      repository: QUEUE_REPOSITORY,
    });
  }
  const done = conversationText(request.messages).includes(
    `@${options.role} finished (done)`
  );
  if (done && !all.includes("post_message")) {
    return toolCall("post_message", { text: APPROVAL_DONE_REPLY });
  }
  if (all.includes("post_message")) {
    return toolCall("wait", { on: "person", reason: "your next ask" });
  }
  // The fixer asked a person (its answer goes straight back to it).
  return toolCall("wait", {
    on: "worker",
    agent: `@${options.role}`,
    reason: `@${options.role} to report`,
  });
};

interface HeldTask {
  done: string;
  summary: string;
  task: string;
}

const QUEUE_HELD: HeldTask = {
  done: QUEUE_DONE_REPLY,
  summary: "Add QUEUE.md",
  task: QUEUE_TASK,
};
const UPDATE_HELD: HeldTask = {
  done: UPDATE_HOLD_DONE_REPLY,
  summary: "Add UPDATE.md",
  task: UPDATE_HOLD_TASK,
};

/** A held task's thread: delegate it, wait for it, say done, wait. */
const heldTaskScript = (
  request: ChatRequest,
  options: FakeLlmOptions,
  held: HeldTask
): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: options.role,
      summary: held.summary,
      task: held.task,
      repository: QUEUE_REPOSITORY,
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
    return toolCall("post_message", { text: held.done });
  }
  if (turn.includes("post_message")) {
    return toolCall("wait", { on: "person", reason: "your next ask" });
  }
  // Later wakes (the person's messages to @fixer run more turns): idle.
  return toolCall("wait", { on: "timer", minutes: 60, reason: "nothing new" });
};

export const TICKET_ASK = "put a ticket in the backlog for a CSV export";
export const TICKET_TITLE = "Export tasks as CSV";
export const TICKET_BODY =
  "Add an Export CSV button to the task list. Done when the file opens in a spreadsheet with one row per task.";
export const TICKET_REPLY_START = "Added to the backlog:";
const TASK_LINK = /\[HND-\d+\]\(\/threads\/hnd-\d+\)/u;

/** create_task's answer this turn: the link to the task it made. */
const createdLink = (messages: ChatMessage[]): string => {
  const result = messages.findLast((message) => message.role === "tool");
  return (result ? messageText(result) : "").match(TASK_LINK)?.[0] ?? "";
};

export const CHAT_TALK_TO_ASK = "I want to talk to the";
/** What someone other than Handoff answers in a chat. */
export const chatHiFrom = (name: string) => `Hi! I'm ${name}.`;

const SPEAKER = /You are (?<name>[^,."\\]+),/u;

/** Who the chat's system prompt says is answering ("Handoff", "Research Lead"). */
const speakerOf = (request: ChatRequest): string => {
  const system = request.messages.find((message) => message.role === "system");
  return (
    (system && SPEAKER.exec(messageText(system))?.groups?.name) || "Handoff"
  );
};

/** The business manager flow (business-manager.ts). */
export const BUSINESS_SAY = "I have a phone shop in Riyadh";
export const MANAGER_NAME = "Riyadh Shop Manager";
export const MANAGER_ASK =
  "Run a summer sale for the shop: posters and a sale post";
export const MANAGER_TASK_MARK = "Shop task:";
export const MANAGER_TASK_TITLE = "Summer sale";
export const MANAGER_CHAT_REPLY =
  "On it. Marketing will make the posters; I'll tell you here when the sale is ready.";
export const MANAGER_REPORT =
  "Summer sale is ready: Marketing made the posters and the sale post. Nothing needs you now.";
export const DEPARTMENT_NAME = "Marketing";
// Not "Poster Designer": the approvals check adds one of those to another
// team first, and a specialist delegates only to its own team's roles.
export const DEPARTMENT_ROLE = "Sale Poster Designer";
const DEPARTMENT_SLUG = "marketing";
const DEPARTMENT_ROLE_SLUG = "sale-poster-designer";

export const MANAGER_OFFER_LINE =
  "I can set up one manager that runs the shop for you and adds a team for each part when it's needed.";

/**
 * Handoff hears about the business: it decides to offer a manager, as a
 * show_ui button it names itself, under one short line.
 */
const offerManagerScript = (request: ChatRequest): Step => {
  if (turnTools(request.messages).includes("show_ui")) {
    return { text: MANAGER_OFFER_LINE };
  }
  return toolCall("show_ui", {
    blocks: [
      {
        type: "buttons",
        buttons: [
          {
            label: `Create ${MANAGER_NAME}`,
            style: "primary",
            action: {
              kind: "create_manager",
              name: MANAGER_NAME,
              about: "your phone shop in Riyadh",
              departments: ["Marketing", "Website", "Operations"],
            },
          },
        ],
      },
    ],
  });
};

/** The Home chat with the manager: start the task, say so in plain words. */
const managerChatScript = (request: ChatRequest): Step => {
  const turn = turnTools(request.messages);
  if (turn.includes("create_task")) {
    return { text: MANAGER_CHAT_REPLY };
  }
  if (
    lastUserText(request.messages).includes(MANAGER_ASK) &&
    !calledTools(request.messages).includes("create_task")
  ) {
    return toolCall("create_task", {
      title: MANAGER_TASK_TITLE,
      description: `${MANAGER_TASK_MARK} posters and a sale post for the summer sale.`,
    });
  }
  return { text: chatHiFrom(MANAGER_NAME) };
};

/**
 * The manager's task: add Marketing (one approval), hand it the posters,
 * report up in plain words. Marketing gives the posters to its Poster
 * Designer and reports to the manager.
 */
const managerTaskScript = (request: ChatRequest): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  const system = request.messages.find((message) => message.role === "system");
  const isDepartment = (system ? messageText(system) : "").includes(
    "You are a specialist orchestrator"
  );
  if (isDepartment) {
    if (!all.includes("delegate")) {
      return toolCall("delegate", {
        role: DEPARTMENT_ROLE_SLUG,
        summary: "Summer sale posters",
        task: "Research what makes a good summer sale poster for a phone shop and report what you made. STRESS-SLOW:6000",
      });
    }
    if (turn.includes("delegate")) {
      return toolCall("wait", {
        on: "worker",
        agent: `@${DEPARTMENT_ROLE_SLUG}`,
        reason: "the posters",
      });
    }
    if (!all.includes("report")) {
      return toolCall("report", {
        verdict: "clear",
        summary: "The summer sale posters and the sale post are done.",
        findings: [],
        forPerson: "The summer sale posters and the sale post are done.",
        kind: "done",
        ready: true,
      });
    }
    return toolCall("wait", { on: "person", reason: "nothing left" });
  }
  if (!all.includes("add_department")) {
    return toolCall("add_department", {
      name: DEPARTMENT_NAME,
      charter: "Posters, posts and offers for the shop.",
      agents: [{ name: DEPARTMENT_ROLE, purpose: "Designs sale posters." }],
      reason: "the summer sale needs posters",
    });
  }
  if (turn.includes("add_department")) {
    return toolCall("wait", {
      on: "approval",
      reason: "your yes to add Marketing",
    });
  }
  if (!all.includes("hand_off")) {
    return toolCall("hand_off", {
      orchestrator: DEPARTMENT_SLUG,
      summary: "Summer sale posters",
      task: "Make the summer sale posters and a sale post.",
      reason: "posters are Marketing's job",
    });
  }
  if (turn.includes("hand_off")) {
    return toolCall("wait", {
      on: "specialist",
      agent: `@${DEPARTMENT_SLUG}`,
      reason: "Marketing's posters",
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: MANAGER_REPORT });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

/** What agents remember (agent-memory.ts): run 1 saves, run 2 recalls. */
export const MEMORY_REMEMBER_ASK = "Remember this: the gym closes at 10pm";
export const MEMORY_FACT = "The gym closes at 10pm";
export const MEMORY_SAVED_REPLY = "Got it, I'll remember that.";
export const MEMORY_RECALL_ASK = "When does the gym close?";
const MEMORY_LINE = /- (?<fact>The gym closes at \d{1,2}(?:am|pm))/u;
export const memoryRecallReply = (fact: string) => `I remember: ${fact}`;

/** A chat persona's memory turns; null for anything else. */
const memoryScript = (request: ChatRequest): Step | null => {
  const said = lastUserText(request.messages);
  const turn = turnTools(request.messages);
  if (said.includes(MEMORY_REMEMBER_ASK)) {
    return turn.includes("remember")
      ? { text: MEMORY_SAVED_REPLY }
      : toolCall("remember", { text: MEMORY_FACT });
  }
  if (said.includes(MEMORY_RECALL_ASK)) {
    // The edited fact only exists in the prompt's memory block.
    const prompt = request.messages.map(messageText).join("\n");
    const fact = MEMORY_LINE.exec(prompt)?.groups?.fact;
    return { text: fact ? memoryRecallReply(fact) : "I don't remember." };
  }
  return null;
};

/** Whoever a chat talks to (not Handoff): memory turns, else hello. */
const personaScript = (request: ChatRequest, speaker: string): Step =>
  memoryScript(request) ?? { text: chatHiFrom(speaker) };

/**
 * The Home chat: answer "hi" in text; start the folder task with
 * create_task; hand the chat over on "talk to the <role>"; answer as
 * whoever the chat talks to.
 */
const chatScript = (request: ChatRequest, options: FakeLlmOptions): Step => {
  const asked = conversationText(request.messages);
  const turn = turnTools(request.messages);
  const speaker = speakerOf(request);
  if (speaker === MANAGER_NAME) {
    return managerChatScript(request);
  }
  if (speaker !== "Handoff") {
    return personaScript(request, speaker);
  }
  if (asked.includes(SHOP_ASK)) {
    return shopScript(request);
  }
  if (lastUserText(request.messages).includes(BUSINESS_SAY)) {
    return offerManagerScript(request);
  }
  if (turn.includes("switch_chat_to")) {
    return { text: "" };
  }
  if (lastUserText(request.messages).includes(CHAT_TALK_TO_ASK)) {
    return toolCall("switch_chat_to", { to: options.role });
  }
  if (lastUserText(request.messages).includes(SHOW_FILES_ASK)) {
    return { text: showFilesReply(options.directFolder.path) };
  }
  if (lastUserText(request.messages).includes(STOP_ASK)) {
    return { slow: STORY_PACE, text: story().join(" ") };
  }
  const ask = lastAsk(request.messages);
  // The turn's input can carry earlier chat messages too: the folder ask wins.
  const listAsked = ask.includes(CHAT_LIST_ASK) && !ask.includes(CHAT_TASK_ASK);
  if (listAsked && turn.length === 0) {
    return { slow: LIST_PACE, text: CHAT_LIST_REPLY };
  }
  if (ask.includes(TICKET_ASK)) {
    if (!turn.includes("create_task")) {
      return toolCall("create_task", {
        title: TICKET_TITLE,
        description: TICKET_BODY,
        status: "backlog",
        relatedTasks: ["HND-1"],
      });
    }
    return {
      text: `${TICKET_REPLY_START} ${createdLink(request.messages)}`,
    };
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
      task: `Research how an orchestrator with role agents is built and report the findings. ${PRESENT_FILES_MARK}: show the chart and clip you made.`,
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
      task: `${options.task} ${PRESENT_FILES_MARK}: show me what you made.`,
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

export const SELF_UPDATE_ASK =
  "Loved the Fern video. Update yourself with this feedback";
export const SELF_UPDATE_SKILL = "fern-documentary";
export const SELF_UPDATE_AGENT_LINE =
  "Collect two reference clips before you start.";
/** A note the lead saves the old way (memory_save); the host's startup move puts it in MEMORY.md. */
export const LEGACY_MEMORY_TITLE = "Fern intro length";
export const LEGACY_MEMORY_LINE = `- ${LEGACY_MEMORY_TITLE}: Keep the intro under ten seconds.`;
export const SELF_UPDATE_REPLY =
  "Updated myself: USER.md has your pacing notes, I added the fern-documentary skill, and the fixer's AGENT.md now says to collect references first.";
const SELF_UPDATE_SKILL_MD = `---
name: ${SELF_UPDATE_SKILL}
description: Use when making a documentary-style explainer video
---

1. Cold open with the strongest shot.
2. Narrate in short, calm lines; no music under narration.`;

/**
 * "Update yourself": the lead changes its own files in this turn (USER.md,
 * a new skill, its team member's AGENT.md), never by delegating, then says
 * in a few lines what changed and waits.
 */
const selfUpdateScript = (
  request: ChatRequest,
  options: FakeLlmOptions
): ToolCall => {
  const all = calledTools(request.messages);
  if (all.includes("delegate")) {
    throw new Error("a self-update was delegated");
  }
  const writes = all.filter((name) => name === "write_agent_file").length;
  const reason = "Feedback on the Fern video";
  // An older habit: one note through the workspace memory tool.
  if (!all.includes("handoff_call")) {
    return toolCall("handoff_call", {
      tool: "memory_save",
      input: {
        kind: "fact",
        title: LEGACY_MEMORY_TITLE,
        body: "Keep the intro under ten seconds.",
        orchestrator: "handoff",
      },
    });
  }
  if (writes === 0) {
    return toolCall("write_agent_file", {
      path: "USER.md",
      content:
        "- Likes the Fern documentary style: calm pacing, no music under narration.",
      reason,
    });
  }
  if (!all.includes("edit_agent_file")) {
    return toolCall("edit_agent_file", {
      path: "USER.md",
      find: "calm pacing",
      replace: "calm pacing, short lines",
      reason,
    });
  }
  if (writes === 1) {
    return toolCall("write_agent_file", {
      path: `skills/${SELF_UPDATE_SKILL}/SKILL.md`,
      content: SELF_UPDATE_SKILL_MD,
      reason,
    });
  }
  if (writes === 2) {
    return toolCall("write_agent_file", {
      agent: options.role,
      path: "AGENT.md",
      content: `${SELF_UPDATE_AGENT_LINE}\n\nFix what the task asks, run the tests, report what you changed.`,
      reason,
    });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: SELF_UPDATE_REPLY });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

/** Asks the person a yes/no question, then goes ahead once answered. */
const needsYouScript = (request: ChatRequest): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("request_human")) {
    return toolCall("request_human", {
      question: NEEDS_YOU_QUESTION,
      forPerson: NEEDS_YOU_QUESTION,
      kind: "question",
    });
  }
  if (turn.includes("request_human")) {
    return toolCall("wait", { on: "person", reason: "your go-ahead" });
  }
  // A later turn: the person answered.
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: NEEDS_YOU_DONE });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

export const SHOP_ASK =
  "I want a marketing team for my shop, I sell computers and phones, take it from there";
export const SHOP_INTRO =
  "Happy to set that up. A few quick questions so the team fits your shop:";
export const SHOP_QUESTIONS = [
  {
    header: "Shop",
    question: "What's your shop called, and which city is it in?",
    type: "text",
    placeholder: "e.g. Tech Corner, Lyon",
  },
  {
    header: "Language",
    question: "Which language should your posts and ads be in?",
    type: "single",
    choices: [
      { label: "English" },
      { label: "French", description: "Most local customers" },
      { label: "Both", description: "English and French" },
    ],
  },
  {
    header: "Channels",
    question: "Where do you want to reach customers?",
    type: "multi",
    choices: [
      { label: "Instagram" },
      { label: "Facebook" },
      { label: "WhatsApp" },
      { label: "Google Maps" },
    ],
  },
];
const ANSWER_LINE = /^A: (?<answer>.*)$/gmu;

/** What the chat says once it has the answers: each answer, in order. */
export const shopDoneReply = (answers: readonly string[]): string =>
  `Got it: ${answers.join(" · ")}. Setting up your marketing team now.`;

/** The answers ("A: …" lines) in this turn's events, and whether JSON came too. */
const formAnswers = (messages: ChatMessage[]) => {
  const text = lastUserText(messages);
  const answers = [...text.matchAll(ANSWER_LINE)].map(
    (match) => match.groups?.answer ?? ""
  );
  return { answers, json: text.includes('{"answers":[') };
};

/** The shop owner's chat: ask the form, then say back what it heard. */
const shopScript = (request: ChatRequest): Step => {
  const turn = turnTools(request.messages);
  if (turn.includes("request_human")) {
    return { text: "" };
  }
  const { answers, json } = formAnswers(request.messages);
  if (answers.length === 0) {
    return toolCall("request_human", {
      question: SHOP_INTRO,
      questions: SHOP_QUESTIONS,
      forPerson: "A few quick questions so the team fits your shop.",
      kind: "question",
    });
  }
  return {
    text: json
      ? shopDoneReply(answers)
      : `The answers came without JSON: ${answers.join(" · ")}`,
  };
};

export const FORM_TASK_ASK = "Plan the spring sale email, ask me what you need";
export const FORM_TASK_INTRO =
  "Two things before I plan the spring sale email:";
export const FORM_TASK_QUESTIONS = [
  {
    header: "Audience",
    question: "Who should get the email?",
    type: "single",
    choices: [{ label: "All customers" }, { label: "Returning customers" }],
  },
  {
    header: "Discount",
    question: "How big is the discount, in percent?",
    type: "number",
    optional: true,
  },
];
export const FORM_TASK_DONE = "Thanks, planning the email with that.";

/** A task that asks a form, waits, and goes on once answered. */
const formTaskScript = (request: ChatRequest): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("request_human")) {
    return toolCall("request_human", {
      question: FORM_TASK_INTRO,
      questions: FORM_TASK_QUESTIONS,
      forPerson: "Two things before I plan the spring sale email.",
      kind: "question",
    });
  }
  if (turn.includes("request_human")) {
    return toolCall("wait", { on: "person", reason: "your answers" });
  }
  if (!all.includes("post_message")) {
    const { answers } = formAnswers(request.messages);
    return toolCall("post_message", {
      text: `${FORM_TASK_DONE} (${answers.join(" · ")})`,
    });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

/** "Check the spring menu on our website <url>": a browsing agent goes. */
const browserScript = (
  request: ChatRequest,
  options: FakeLlmOptions
): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    const url = PAGE_URL.exec(conversationText(request.messages))?.[0] ?? "";
    return toolCall("delegate", {
      role: options.role,
      summary: "Check the spring menu on the website",
      task: `Open the website and check the spring menu. ${BROWSER_VISIT_MARK}${url}`,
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
    return toolCall("post_message", { text: BROWSER_REPLY });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

/**
 * The Antigravity task: delegate once, wait; when the run is blocked on
 * Google's sign-in, say once that it waits for Reconnect, then wait on the
 * person. Never delegates again (the e2e checks agy ran once).
 */
const googleAuthScript = (
  request: ChatRequest,
  options: FakeLlmOptions
): ToolCall => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: options.role,
      summary: "Make the spring sale poster",
      task: GOOGLE_AUTH_ASK,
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
    const noted = conversationText(request.messages).includes(
      SIGN_IN_WAKE_PHRASE
    );
    return toolCall("post_message", {
      text: noted ? GOOGLE_AUTH_WAITING : GOOGLE_AUTH_NO_NOTE,
    });
  }
  return toolCall("wait", { on: "person", reason: "Google to be reconnected" });
};

/** The script: what the orchestrator does next. */
const nextCall = (request: ChatRequest, options: FakeLlmOptions): Step => {
  const asked = conversationText(request.messages);
  const available = new Set(request.tools?.map((tool) => tool.function.name));
  if (available.has("create_task")) {
    return chatScript(request, options);
  }
  if (asked.includes(MANAGER_TASK_MARK)) {
    return managerTaskScript(request);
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
  if (asked.includes(NEEDS_YOU_ASK)) {
    return needsYouScript(request);
  }
  if (asked.includes(FORM_TASK_ASK)) {
    return formTaskScript(request);
  }
  if (asked.includes(GOOGLE_AUTH_ASK)) {
    return googleAuthScript(request, options);
  }
  const approvalHeld = approvalTest(asked);
  if (approvalHeld !== undefined) {
    return approvalScript(request, options, approvalHeld);
  }
  if (asked.includes(QUEUE_ASK)) {
    return heldTaskScript(request, options, QUEUE_HELD);
  }
  if (asked.includes(UPDATE_HOLD_ASK)) {
    return heldTaskScript(request, options, UPDATE_HELD);
  }
  if (asked.includes(BROWSER_ASK)) {
    return browserScript(request, options);
  }
  if (asked.includes(SELF_UPDATE_ASK)) {
    return selfUpdateScript(request, options);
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

const GOOGLE_MODEL = /^google-/u;

/** A Google CLI model's request, answered by the runtime's gateway. */
const viaRuntime = async (
  gateway: NonNullable<FakeLlmOptions["googleGateway"]>,
  request: ChatRequest,
  signal: AbortSignal
): Promise<Response> => {
  const response = await fetch(`${gateway.url}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${gateway.secret()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(request),
    signal,
  });
  return new Response(response.body, {
    status: response.status,
    headers: response.headers,
  });
};

export const startFakeLlm = (options: FakeLlmOptions) => {
  const calls: string[] = [];
  const server = serveChatCompletions(options.port, (request, signal) => {
    if (options.googleGateway && GOOGLE_MODEL.test(request.model)) {
      calls.push(`google:${request.model}`);
      return viaRuntime(options.googleGateway, request, signal);
    }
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
    const system = String(request.messages[0]?.content ?? "");
    if (system.startsWith(DRAFT_PROMPT_START)) {
      calls.push("team_draft");
      return textJson(request, JSON.stringify(DRAFTED_TEAM));
    }
    if (system.startsWith(INSTRUCTIONS_PROMPT_START)) {
      calls.push("agent_instructions");
      return textJson(request, WRITTEN_INSTRUCTIONS);
    }
    if (
      String(request.messages[0]?.content ?? "").startsWith(TITLE_PROMPT_START)
    ) {
      calls.push("chat_title");
      return textJson(request, `"${CHAT_TITLE}."`);
    }
    const failure = failureFor(request);
    if (failure) {
      calls.push("model_failure");
      return failure;
    }
    const step = nextCall(request, options);
    calls.push(stepName(step));
    return stepResponse(request, step, signal);
  });
  return { calls, ...server };
};
