/**
 * The scripted model of the newcomer journeys (newcomers.ts): people who
 * have never seen Handoff, each with a real problem. It answers the way a
 * good assistant would for that problem (the replies are written by hand,
 * so the journey can judge the app around them, not the model): a chat is
 * matched to a SCENARIO by the person's first message, and each message
 * they send gets that scenario's next turn, a reply, or a task started with
 * create_task and then a reply. The task's lead may ask a question first
 * (request_human), then delegates to a role on the team, waits for the
 * worker (stub-claude.mjs NEWCOMER-RESULT writes the deliverable), posts
 * the scenario's report and closes the task.
 * Replies stream at a reading pace. No real model is involved: what the
 * replies say "needs a real-model check".
 */
import { writeFileSync } from "node:fs";
import type { ChatRequest, Step } from "./lib/openai-fake.ts";
import {
  calledTools,
  conversationText,
  serveChatCompletions,
  stepName,
  stepResponse,
  textJson,
  toolCall,
  turnTools,
} from "./lib/openai-fake.ts";
import { lastUserText, peopleSaid, textOf } from "./personas-llm.ts";

export interface ScenarioTask {
  /** A question the task asks the person before it starts (request_human). */
  ask?: string;
  brief: string;
  /** The deliverable the worker writes: its file name and text. */
  file: string;
  /** Roles to hand it to, in order of preference (else the first role). */
  prefer: string[];
  /** What the task posts when it is done. */
  report: string;
  result: string;
  title: string;
}

export interface ScenarioTurn {
  /** Pass what the person said to the chat's open task (message_task). */
  relay?: boolean;
  say: string;
  task?: ScenarioTask;
}

export interface Scenario {
  id: string;
  /** Matches the person's first message. */
  opens: RegExp;
  title: string;
  /** One per message the person sends; the last repeats. */
  turns: ScenarioTurn[];
}

const ORDERS = `# Cake orders: this week

| Pickup | Name | Order | Paid | Note |
|---|---|---|---|---|
| Fri 10:00 | Amina | Chocolate cake, 12 people | yes | "Happy birthday Lina" |
| Fri 16:00 | Mr. Haddad | 2 dozen cupcakes | no | |
| Sat ? | Joelle | Wedding tiers (3) | deposit | pickup time missing |
| Sat 11:30 | Karim | Lemon tart | yes | gluten free |

3 orders have no pickup time: Joelle, Sami, Nour. Reply to them first.`;

export const SCENARIOS: Scenario[] = [
  {
    id: "bakery",
    opens: /whatsapp/iu,
    title: "WhatsApp cake orders",
    turns: [
      {
        say: "I can't read your WhatsApp myself, but I can turn your orders into one tidy list. In WhatsApp, open the orders chat, tap ⋮ → More → Export chat → Without media, then drop the file here with the + button.",
      },
      {
        say: "Got the chat. I've started a task that reads it and builds your order list; I'll post it here when it's done.",
        task: {
          title: "Turn WhatsApp orders into a list",
          brief:
            "Read the exported WhatsApp chat and list every cake order: pickup time, name, what, paid, notes. Flag orders missing a pickup time.",
          prefer: ["data-clerk", "coordinator"],
          file: "orders.md",
          result: ORDERS,
          report:
            "Found 23 orders for this week. 3 have no pickup time (Joelle, Sami, Nour). The list is in orders.md.",
        },
      },
      {
        say: "WhatsApp doesn't let apps read chats, so I can't fetch them on my own. If you export the chat into one folder each evening, a routine can turn it into the list at 8 pm. Want me to set that up?",
      },
    ],
  },
  {
    id: "lawyer",
    opens: /where do my files go|used for training/iu,
    title: "Contract summaries",
    turns: [
      {
        say: "Fair question. Your files stay on this computer. To read them, their text is sent to the AI service you chose at setup, and nowhere else. Nothing is shared with other people unless you ask.",
      },
      {
        say: "Thanks. I've started a task to summarize the three contracts: parties, term, termination, and anything unusual.",
        task: {
          title: "Summarize 3 contracts",
          brief:
            "Summarize each attached contract: parties, term, termination, unusual clauses.",
          prefer: ["coordinator"],
          file: "contract-summaries.md",
          result:
            "# 3 contracts\n\n## Lease – Dupont SARL\nParties: ... Term: 3 years. Termination: 6 months notice.\nUnusual: rent rises 4% a year, not indexed.",
          report:
            "Done. One thing to look at: the Dupont lease raises rent 4% a year, which is above index. Summaries are in contract-summaries.md.",
        },
      },
    ],
  },
  {
    id: "teacher",
    opens: /grade|essays/iu,
    title: "Grading essays",
    turns: [
      {
        say: "Happy to grade them. I've started a task: a mark out of 20 and two lines of feedback for each, using your rubric.",
        task: {
          title: "Grade the essays",
          brief:
            "Grade each essay out of 20 (argument, evidence, spelling) with two lines of feedback.",
          prefer: ["checker", "coordinator"],
          file: "grades.md",
          result:
            "# Grades\n\n| Student | Mark | Feedback |\n|---|---|---|\n| essay-01 | 14/20 | Clear argument; needs sources. |",
          report:
            "Graded. The class average is 12.5/20; four essays need a second look for possible copying. Grades are in grades.md.",
        },
      },
    ],
  },
  {
    id: "landlord",
    opens: /tenants|\brent\b/iu,
    title: "Rent reminders",
    turns: [
      {
        say: "Sure. How do you usually reach them, email or text? And who is late, with how much?",
      },
      {
        say: "To send emails for you I'd need your email account connected (Tools, then connect Gmail or Outlook). Or I can write the three reminders now and you send them yourself. Which do you prefer?",
      },
      {
        say: "On it. I've started a task that writes the three reminders, polite but firm.",
        task: {
          title: "Write 3 rent reminders",
          brief:
            "Write three short rent reminder emails: Ahmed 650 €, Julie 700 €, Marc 650 €. Polite, firm, with a pay-by date.",
          prefer: ["reply-writer"],
          file: "rent-reminders.md",
          result:
            "# Rent reminders\n\n## Ahmed\nHello Ahmed, a reminder that this month's rent (650 €) hasn't arrived yet...",
          report:
            "Here are the three reminders, ready to copy into your email: rent-reminders.md.",
        },
      },
    ],
  },
  {
    id: "youtuber",
    opens: /shorts|clips/iu,
    title: "Video into shorts",
    turns: [
      {
        say: "Long videos are too big to attach. Which folder is the video in (for example “Videos”)? I'll find it and cut the shorts there.",
      },
    ],
  },
  {
    id: "hr",
    opens: /CVs|resumes/iu,
    title: "Shortlist CVs",
    turns: [
      {
        say: "I can do that. Which folder are the CVs in? And tell me the 3 things that matter most for the role.",
      },
      {
        say: "Thanks. I've started a task that reads every CV and shortlists the 10 best, with a line on why.",
        task: {
          title: "Shortlist 10 CVs",
          brief:
            "Read the CVs in the chosen folder and shortlist the 10 best for a junior accountant, with one line each on why.",
          prefer: ["data-clerk"],
          file: "shortlist.md",
          result:
            "# Shortlist\n\n1. Leila M. – 2 years in audit, Excel, French/English.",
          report: "Shortlisted 10 of 200. The list is in shortlist.md.",
        },
      },
    ],
  },
  {
    id: "party",
    opens: /party|birthday/iu,
    title: "Birthday party plan",
    turns: [
      {
        say: "What fun! Here's a plan for 12 kids, 2 hours:\n\n1. Invitations out this week\n2. Unicorn cake ordered by Wednesday\n3. Games: treasure hunt, musical chairs, face painting\n4. Party bags: 12 × small toy and sweets\n\nWant me to write the invitation?",
      },
      {
        say: "I can write the invitation now. To send it to the parents I'd need your email connected (Tools); otherwise I'll give you the text to send from your phone.",
      },
    ],
  },
  {
    id: "receipts",
    opens: /receipts/iu,
    title: "Receipts to spreadsheet",
    turns: [
      {
        say: "I've started a task that reads each receipt and puts date, shop, amount and VAT into a spreadsheet.",
        task: {
          title: "Receipts into a spreadsheet",
          brief:
            "Read each receipt photo: date, shop, amount, VAT. Make a CSV.",
          prefer: ["data-clerk"],
          file: "receipts.csv",
          result:
            "date,shop,amount,vat\n2026-12-02,Carrefour,42.10,7.02\n2026-12-03,Total,60.00,10.00",
          report:
            "Read 10 receipts: 611.40 € in total, 101.90 € VAT. One was too blurry to read. The spreadsheet is receipts.csv.",
        },
      },
    ],
  },
  {
    id: "gym",
    opens: /\bgym\b/iu,
    title: "Win back gym members",
    turns: [
      {
        say: "That's the most common drop-off point. Three things work well: a check-in message at week 6, a free class with a friend, and a personal call when someone misses 2 weeks. Want me to write a 3-message win-back sequence you can send?",
      },
      {
        say: "Great, I've started a task that writes the three messages.",
        task: {
          title: "Write a win-back sequence",
          brief:
            "Write 3 short win-back messages for gym members who stopped coming after 2 months.",
          prefer: ["reply-writer", "help-writer"],
          file: "win-back.md",
          result:
            "# Win-back messages\n\n1. (week 6) Hey {name}, we miss you at the 7 am class...",
          report: "Three messages, ready to send by SMS or email: win-back.md.",
        },
      },
    ],
  },
  {
    id: "spanish",
    opens: /tienda|hola/iu,
    title: "Vender por internet",
    turns: [
      {
        say: "¡Hola! Buena idea. Para empezar:\n\n1. Elige dónde vender: Instagram Shop, Vinted o tu propia tienda (Shopify).\n2. Haz buenas fotos de 10 prendas.\n3. Escribe descripciones cortas con talla y precio.\n\n¿Quieres que escriba las descripciones? Envíame las fotos con el botón +.",
      },
    ],
  },
  {
    id: "vague",
    opens: /help me with my business/iu,
    title: "Help with the business",
    turns: [
      {
        say: "Happy to. What's the business, and what eats most of your time this week?",
      },
      {
        say: "Let's start with one thing. Pick a number:\n1. Answering customer messages\n2. Posting on social media\n3. Keeping track of money",
      },
      {
        say: "Good choice. I've started a task that drafts a week of posts for you to approve.",
        task: {
          title: "A week of social posts",
          brief: "Draft 7 short social media posts for a small business.",
          prefer: ["help-writer", "reply-writer"],
          file: "posts.md",
          result: "# 7 posts\n\nMon: Behind the scenes at 6 am...",
          report: "Here are 7 posts for next week: posts.md.",
        },
      },
    ],
  },
  {
    id: "impatient",
    opens: /logo/iu,
    title: "Coffee shop logo",
    turns: [
      {
        say: "I'm here! I can't draw images myself, but I can write 3 logo ideas with colours and fonts that a designer (or a tool like Canva) can make in minutes. Want those?",
      },
    ],
  },
  {
    id: "confused",
    opens: /^what is this/iu,
    title: "What Handoff is",
    turns: [
      {
        say: 'I\'m Handoff, your assistant. Tell me a job in plain words, like "turn these receipts into a spreadsheet" or "write replies to my reviews", and I do it or hand it to an agent on your team. You\'ll see the work under Tasks and the results here.',
      },
    ],
  },
  {
    id: "cost",
    opens: /\bcost\b|charge my card/iu,
    title: "What it costs",
    turns: [
      {
        say: "Handoff runs on this computer. The thinking is done by the AI service you picked at setup (your Claude plan), so you pay that service, not Handoff. Each task shows what it cost.",
      },
    ],
  },
  {
    id: "listing",
    opens: /listing|apartment/iu,
    title: "Apartment listing",
    turns: [
      {
        say: "Lovely place. I've started a task that writes the listing from your photos.",
        task: {
          title: "Write the apartment listing",
          brief:
            "Write a listing for a 2-bedroom, 75 m² apartment in Lyon from the photos.",
          prefer: ["help-writer", "reply-writer"],
          file: "listing.md",
          result:
            "# Bright 2-bed in Croix-Rousse, 75 m²\n\nSun-filled living room with parquet floors...",
          report: "Here's the listing, about 150 words: listing.md.",
        },
      },
    ],
  },
  {
    id: "podcast",
    opens: /transcribe/iu,
    title: "Podcast transcript",
    turns: [
      {
        say: "Audio can't be attached here. Which folder is the episode in? An agent can transcribe it there.",
      },
    ],
  },
  {
    id: "reviews",
    opens: /reviews/iu,
    title: "Google review replies",
    turns: [
      {
        say: "I can't reach your Google Business account from here. Paste the reviews in this chat and I'll write a reply to each.",
      },
      {
        say: "Here are replies you can paste:\n\n1. Thank you, Sofia! We're glad the tagine hit the spot. See you soon.\n2. Sorry about the wait, Marc. Saturday was busier than planned; next time ask for Yassine and he'll look after you.\n3. Merci Claire ! À bientôt.",
      },
    ],
  },
  {
    id: "invoice",
    opens: /invoice/iu,
    title: "Invoice for Acme",
    turns: [
      {
        say: "I've started a task that makes the invoice.",
        task: {
          title: "Invoice for Acme",
          ask: "What name and address should go at the top of the invoice (yours)?",
          brief: "Make an invoice for Acme: 12 hours at 50 €, due in 30 days.",
          prefer: ["data-clerk", "coordinator"],
          file: "invoice-acme.md",
          result:
            "# Invoice 2026-014\n\nAcme · 12 h × 50 € = 600 € · Due 27 January 2027",
          report:
            "The invoice is ready: invoice-acme.md (600 €, due 27 January).",
        },
      },
      {
        relay: true,
        say: "Thanks, I passed that to the task.",
      },
    ],
  },
];

const GENERIC: Scenario = {
  id: "generic",
  opens: /.^/u,
  title: "New chat",
  turns: [{ say: "Tell me a bit more about what you need." }],
};

const TITLE_PROMPT_START = "You name chat conversations.";
const READING_PACE = { ms: 60, words: 4 };
/** A person's line in the state's "Recent timeline". */
const PERSON_LINE = /^\[[^\]\n]+\] @(?!handoff\b)[\w.-]+: (?<text>.*)$/gmu;
/** A role line of the lead's team ("- reply-writer (Reply writer) [ask; ..."). */
const ROLE_SLUG = /^- (?<slug>[\w-]+) \([^)\n]+\) \[/gmu;
const WORKER_ENDED = /\[worker-(?:finished|failed|stopped)\b/u;
const RESULT_MARK = "NEWCOMER-RESULT:";
const TOOL_RESULT_CLIP = 300;

/** Everything people said in this thread, oldest first. */
const personLines = (request: ChatRequest): string[] => {
  const lines = [...lastUserText(request.messages).matchAll(PERSON_LINE)].map(
    (match) => match.groups?.text ?? ""
  );
  return lines.length > 0 ? lines : peopleSaid(request.messages);
};

const scenarioOf = (text: string): Scenario =>
  SCENARIOS.find((scenario) => scenario.opens.test(text)) ?? GENERIC;

const say = (text: string): Step => ({ slow: READING_PACE, text });

const TASK_REF = /HND-\d+/u;

/** The ref of the task this chat started (create_task's result). */
const startedRef = (request: ChatRequest): string | undefined =>
  request.messages
    .filter((message) => message.role === "tool")
    .map((message) => TASK_REF.exec(textOf(message))?.[0])
    .find(Boolean);

const chatStep = (request: ChatRequest): Step => {
  if (peopleSaid(request.messages).length === 0) {
    return toolCall("wait", { on: "person", reason: "your next message" });
  }
  const lines = personLines(request);
  const scenario = scenarioOf(lines[0] ?? "");
  const turn =
    scenario.turns[Math.min(lines.length, scenario.turns.length) - 1] ??
    GENERIC.turns[0];
  if (!turn) {
    return say("Tell me more.");
  }
  if (turn.task && !turnTools(request.messages).includes("create_task")) {
    return toolCall("create_task", {
      title: turn.task.title,
      description: turn.task.brief,
    });
  }
  if (turn.relay && !turnTools(request.messages).includes("message_task")) {
    const ref = startedRef(request);
    if (ref) {
      return toolCall("message_task", {
        task: ref,
        message: peopleSaid(request.messages).at(-1) ?? "",
      });
    }
  }
  return say(turn.say);
};

const taskOf = (text: string): ScenarioTask | undefined =>
  SCENARIOS.flatMap((scenario) => scenario.turns)
    .map((turn) => turn.task)
    .find((task) => task && text.includes(task.title));

const roleFor = (task: ScenarioTask, text: string): string => {
  const slugs = [...text.matchAll(ROLE_SLUG)].map(
    (match) => match.groups?.slug ?? ""
  );
  return (
    slugs.find((slug) => task.prefer.some((want) => slug.includes(want))) ??
    slugs[0] ??
    "investigator"
  );
};

/** Whether a wake after the delegate call says the worker ended. */
const workerEnded = (request: ChatRequest): boolean => {
  const at = request.messages.findIndex((message) =>
    (message.tool_calls ?? []).some((call) => call.function.name === "delegate")
  );
  return (
    at !== -1 &&
    request.messages
      .slice(at + 1)
      .some(
        (message) =>
          message.role === "user" && WORKER_ENDED.test(textOf(message))
      )
  );
};

const taskStep = (request: ChatRequest, task: ScenarioTask): Step => {
  const all = calledTools(request.messages);
  const turn = turnTools(request.messages);
  if (task.ask && !all.includes("request_human")) {
    return toolCall("request_human", {
      question: task.ask,
      forPerson: task.ask,
      kind: "question",
    });
  }
  if (task.ask && !all.includes("delegate") && turn.includes("request_human")) {
    return toolCall("wait", { on: "person", reason: "your answer" });
  }
  if (!all.includes("delegate")) {
    return toolCall("delegate", {
      role: roleFor(task, request.messages.map(textOf).join("\n")),
      summary: task.title,
      task: `${task.brief}\n\n${RESULT_MARK}${task.file}`,
    });
  }
  if (turn.includes("delegate") || !workerEnded(request)) {
    return toolCall("wait", { on: "worker", reason: "the agent to finish" });
  }
  if (!all.includes("post_message")) {
    return toolCall("post_message", { text: task.report });
  }
  if (!all.includes("set_status")) {
    return toolCall("set_status", { status: "done" });
  }
  return toolCall("wait", { on: "person", reason: "your next ask" });
};

let dumped = false;

const LANGUAGE_LINE = /They read Handoff in [^:\n]+/u;

export const startNewcomersLlm = (options: { port: number }) => {
  const calls: string[] = [];
  /** The app-language lines the agents were given (the person's language). */
  const languageLines = new Set<string>();
  const server = serveChatCompletions(options.port, (request, signal) => {
    const system = textOf(request.messages[0] ?? { role: "system" });
    const tools = request.tools?.map((tool) => tool.function.name) ?? [];
    if (system.startsWith(TITLE_PROMPT_START)) {
      return textJson(
        request,
        scenarioOf(lastUserText(request.messages)).title
      );
    }
    let step: Step;
    let kind = "other";
    const conversation = conversationText(request.messages);
    const language = LANGUAGE_LINE.exec(conversation)?.[0];
    if (language) {
      languageLines.add(language);
    }
    const task = taskOf(conversation);
    const dump = process.env.NEWCOMERS_DUMP;
    if (dump && task && !dumped) {
      dumped = true;
      writeFileSync(dump, JSON.stringify(request, null, 2));
    }
    if (tools.includes("create_task")) {
      kind = "chat";
      step = chatStep(request);
    } else if (task) {
      kind = `task:${task.file}`;
      step = taskStep(request, task);
    } else {
      step = toolCall("wait", { on: "person", reason: "your next ask" });
    }
    const lastTool = request.messages.findLast(
      (message) => message.role === "tool"
    );
    const result = lastTool ? textOf(lastTool).slice(0, TOOL_RESULT_CLIP) : "";
    calls.push(`${kind} ${stepName(step)}${result ? ` <- ${result}` : ""}`);
    return stepResponse(request, step, signal);
  });
  return { calls, languageLines, ...server };
};
