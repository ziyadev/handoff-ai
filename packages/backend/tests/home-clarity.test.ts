import { describe, expect, test } from "bun:test";
import type { AgentSays } from "../convex/agentSays";
import {
  firstLine,
  forPersonOf,
  saysProblem,
  signInSays,
  toSays,
} from "../convex/agentSays";
import { reportResult } from "../convex/handoffTools/worker";
import { orchestratorToolSchemas } from "../convex/orchestratorTools";
import type { GateReport, TaskCardInput } from "../convex/taskCardModel";
import {
  buildOverview,
  buildTaskCard,
  cardChatLine,
  openReviewIssues,
} from "../convex/taskCardModel";
import { HOW_TO_NOTE, reportWakeText } from "../convex/workerReports";

// Home chat clarity: what a non-technical person sees about their tasks is
// what the agents stated for them (agentSays.ts: forPerson, kind, ready,
// service/account), never a guess from the agents' own words. Each case
// below was a real bug when the app guessed with word lists.

const PASTE_CODE = /paste|authori[sz]ation code/iu;

const says = (fields: Partial<AgentSays> & { forPerson: string }): AgentSays =>
  ({ kind: "done", ready: true, ...fields }) as AgentSays;

const report = (
  authorKey: string,
  at: number,
  fields: Partial<AgentSays> & { forPerson: string },
  summary = fields.forPerson
): GateReport => ({ authorKey, at, summary, says: says(fields) });

const BASE: TaskCardInput = {
  key: "HND-15",
  title: "Shop tracker for Riyadh Shop",
  status: "progress",
  todos: [
    { title: "Set up the sales sheet", status: "done" },
    { title: "Add the repairs list", status: "done" },
    { title: "Write the guides in Arabic and French", status: "done" },
    { title: "Check the totals", status: "done" },
    { title: "Hand it over", status: "in_progress" },
  ],
  files: [],
  members: [
    {
      key: "handoff",
      kind: "team",
      name: "Handoff",
      isLead: true,
      working: false,
    },
    {
      key: "builder",
      kind: "role",
      name: "Builder",
      slug: "builder",
      working: true,
    },
    {
      key: "reviewer",
      kind: "role",
      name: "Reviewer",
      slug: "reviewer",
      working: false,
    },
  ],
  teams: [],
  reports: [],
};

const TRACKER = {
  path: "/Users/z/Handoff/tracker.xlsx",
  name: "tracker.xlsx",
  kind: "other" as const,
  size: 2048,
  mime: "application/vnd.ms-excel",
};

describe("the tools make agents state it", () => {
  test("request_human, report and report_result require the fields", () => {
    const ask = orchestratorToolSchemas.request_human;
    expect(ask.safeParse({ question: "Which day?" }).success).toBe(false);
    expect(
      ask.safeParse({
        question: "Which day?",
        forPerson: "Which day works for you?",
        kind: "choice",
      }).success
    ).toBe(true);
    expect(
      ask.safeParse({ question: "x", forPerson: "x", kind: "done" }).success
    ).toBe(false);
    const specialist = orchestratorToolSchemas.report;
    const card = { verdict: "clear", summary: "Fine.", findings: [] };
    expect(specialist.safeParse(card).success).toBe(false);
    expect(
      specialist.safeParse({
        ...card,
        forPerson: "No blockers, all good.",
        kind: "done",
        ready: true,
      }).success
    ).toBe(true);
    const worker = reportResult.input;
    expect(worker.safeParse({ status: "done", summary: "Done." }).success).toBe(
      false
    );
    expect(
      worker.safeParse({
        status: "done",
        summary: "Done.",
        forPerson: "Done.",
        kind: "done",
        ready: true,
      }).success
    ).toBe(true);
  });
});

describe("what the agents said for the person", () => {
  test("lines that a word list used to drop show as written", () => {
    const card = buildTaskCard({
      ...BASE,
      reports: [
        report("analyst", 1, {
          forPerson: "I ran the numbers for March.",
          kind: "progress",
          ready: false,
        }),
        report("designer", 2, { forPerson: "Your menu.pdf is ready." }),
        report("banker", 3, {
          forPerson: "Opened the account at the Main St branch.",
        }),
      ],
    });
    expect(card.done).toEqual([
      "I ran the numbers for March.",
      "Your menu.pdf is ready.",
      "Opened the account at the Main St branch.",
    ]);
  });

  test("the agent's own technical words never reach the card", () => {
    const raw =
      'Fixed Résumé!B20 SUMIFS(H, I, "Livré") so delivered repairs count; reran node dev/test.js: 14 checks pass.';
    const card = buildTaskCard({
      ...BASE,
      todos: [{ title: "Fix Résumé!B20 SUMIFS", status: "done" }],
      reports: [
        report(
          "builder",
          1,
          { forPerson: "Delivered repairs now count in your totals." },
          raw
        ),
      ],
    });
    expect(card.done).toEqual(["Delivered repairs now count in your totals."]);
    expect(JSON.stringify(card)).not.toContain("SUMIFS");
    expect(JSON.stringify(card)).not.toContain("dev/test.js");
  });

  test("a finished task with nothing to open says what was done", () => {
    const card = buildTaskCard({
      ...BASE,
      status: "done",
      todos: [],
      reports: [report("writer", 1, { forPerson: "Replied to all 3 emails." })],
    });
    expect(card.status).toBe("done");
    expect(card.next).toBe("Replied to all 3 emails.");
  });

  test("old rows without fields fall back to the agent's first line", () => {
    expect(
      firstLine("**[Menu](/x/menu.pdf)** is ready.\nSecond line.", 80)
    ).toBe("Menu is ready.");
    expect(forPersonOf(undefined, "- Which day works?", 80)).toBe(
      "Which day works?"
    );
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: {
        question: "What are your opening hours?\nFill [HOURS] in post 2.",
      },
    });
    expect(card.next).toBe("What are your opening hours?");
    // No fields: the plan's done items, as the lead wrote them.
    expect(buildTaskCard(BASE).done).toEqual([
      "Add the repairs list",
      "Write the guides in Arabic and French",
      "Check the totals",
    ]);
  });
});

describe("the status gate (ready)", () => {
  test("'No blockers' with ready true is a pass, never stuck on Working", () => {
    const reports = [
      report("reviewer", 1, { forPerson: "No blockers, all good." }),
    ];
    expect(openReviewIssues(reports)).toEqual([]);
    const card = buildTaskCard({
      ...BASE,
      status: "done",
      files: [TRACKER],
      reports,
    });
    expect(card.status).toBe("ready");
  });

  test("ready false holds done back until the same agent says ready", () => {
    const notYet = report("reviewer", 1, {
      forPerson: "Two totals are still wrong.",
      kind: "progress",
      ready: false,
    });
    expect(openReviewIssues([notYet])).toEqual(["reviewer"]);
    const card = buildTaskCard({
      ...BASE,
      status: "done",
      files: [TRACKER],
      reports: [notYet],
    });
    expect(card.status).toBe("working");
    expect(card.openReview).toEqual(["reviewer"]);
    expect(card.next.toLowerCase()).not.toContain("not ready");
    expect(
      openReviewIssues([
        notYet,
        report("reviewer", 2, { forPerson: "All fixed now." }),
      ])
    ).toEqual([]);
  });

  test("old report cards without fields use their verdict, not their words", () => {
    expect(
      openReviewIssues([
        { authorKey: "qa", at: 1, verdict: "action-needed", summary: "Hm." },
        {
          authorKey: "reviewer",
          at: 1,
          verdict: "clear",
          summary: "No blockers.",
        },
        { authorKey: "builder", at: 1, summary: "Not ready yet." },
      ])
    ).toEqual(["qa"]);
  });
});

describe("the task card", () => {
  test("working: the plan's step on now", () => {
    const card = buildTaskCard(BASE);
    expect(card.status).toBe("working");
    expect(card.statusLabel).toBe("Working");
    expect(card.next).toBe("Now: Hand it over");
    expect(card.action).toBeUndefined();
  });

  test("done with a file: Ready for you, with one button that opens it", () => {
    const card = buildTaskCard({ ...BASE, status: "done", files: [TRACKER] });
    expect(card.status).toBe("ready");
    expect(card.statusLabel).toBe("Ready for you");
    expect(card.action).toEqual({
      kind: "open-file",
      label: "Open file",
      path: TRACKER.path,
    });
    expect(cardChatLine(card, "[HND-15](/threads/hnd-15)")).toBe(
      "[HND-15](/threads/hnd-15) Shop tracker for Riyadh Shop: tracker.xlsx is ready to open."
    );
  });

  test("a question: Needs you, its plain line, an Answer button", () => {
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: {
        question:
          "What are the shop's address and opening hours? Fill [ADDRESS] in post 2.",
        says: says({
          forPerson: "What are the shop's address and opening hours?",
          kind: "question",
          ready: false,
        }),
      },
    });
    expect(card.status).toBe("needs-you");
    expect(card.next).toBe("What are the shop's address and opening hours?");
    expect(card.action).toEqual({ kind: "answer", label: "Answer" });
    expect(card.steps).toEqual([]);
  });

  test("a quota question is a real question, not a setup problem", () => {
    const question = "Your event quota is 50 guests, should I cap it?";
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: {
        question,
        says: says({ forPerson: question, kind: "question", ready: false }),
      },
    });
    expect(card.next).toBe(question);
    expect(card.action).toEqual({ kind: "answer", label: "Answer" });
  });

  test("a choice with bullets stays a choice, never a done-checklist", () => {
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: {
        question: "Which colour?\n• Blue\n• Red",
        says: says({
          forPerson: "Which colour do you want?",
          kind: "choice",
          ready: false,
        }),
      },
    });
    expect(card.steps).toEqual([]);
    expect(card.action).toEqual({ kind: "answer", label: "Answer" });
    expect(card.line).toBe("has a choice for you");
  });

  test("Handoff's own AI sign-in: one Reconnect button for its service", () => {
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: {
        question: "Google Antigravity sign-in failed or timed out.",
        says: says({
          forPerson: "Google needs you to sign in again.",
          kind: "setup-problem",
          ready: false,
          service: "Google",
          account: "handoff-ai-login",
        }),
      },
    });
    expect(card.next).toBe(
      "Your Google sign-in needs a refresh. Reconnect it and the work goes on."
    );
    expect(card.action).toEqual({
      kind: "fix",
      label: "Reconnect Google",
      href: "/settings/ai-subscription",
    });
  });

  test("another service's account is a question in a form, never the AI sign-in page", () => {
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: {
        question: "Your Shopify credentials expired. Can you sign in again?",
        says: says({
          forPerson: "Your Shopify login expired: please fill it in again.",
          kind: "setup-problem",
          ready: false,
          service: "Shopify",
          account: "third-party",
        }),
      },
    });
    expect(card.action).toEqual({ kind: "answer", label: "Answer" });
    expect(card.next).toBe(
      "Your Shopify login expired: please fill it in again."
    );
  });

  test("a run blocked on its sign-in (the runtime's typed auth failure): the same Reconnect button", () => {
    const blocked = signInSays("antigravity");
    expect(blocked).toMatchObject({
      kind: "setup-problem",
      account: "handoff-ai-login",
      service: "Google",
    });
    const card = buildTaskCard({ ...BASE, signIn: blocked });
    expect(card.status).toBe("needs-you");
    expect(card.action).toEqual({
      kind: "fix",
      label: "Reconnect Google",
      href: "/settings/ai-subscription",
    });
    expect(card.next).not.toMatch(PASTE_CODE);
    expect(signInSays("codex").service).toBe("ChatGPT");
  });

  test("a team it made: Meet button that opens the team's peek", () => {
    const card = buildTaskCard({
      ...BASE,
      status: "done",
      teams: [{ kind: "team", name: "Marketing", slug: "marketing" }],
    });
    expect(card.status).toBe("ready");
    expect(card.action).toEqual({
      kind: "peek",
      label: "Meet Marketing",
      peek: "team:marketing",
    });
  });
});

describe("Where are we?", () => {
  test("one line per task, needs-you first, from data", () => {
    const tracker = buildTaskCard({
      ...BASE,
      status: "done",
      files: [TRACKER],
    });
    const marketing = buildTaskCard({
      ...BASE,
      key: "HND-14",
      title: "Marketing for Riyadh Shop",
      attention: "needs-you",
      ask: {
        question: "What's the shop's address?",
        says: says({
          forPerson: "What's the shop's address?",
          kind: "question",
          ready: false,
        }),
      },
    });
    const overview = buildOverview([tracker, marketing]);
    expect(overview.headline).toBe("2 tasks: 1 needs you, 1 is ready for you.");
    expect(overview.lines.map((line) => line.text)).toEqual([
      "Marketing for Riyadh Shop (2 agents): has a question for you.",
      "Shop tracker for Riyadh Shop (2 agents): tracker.xlsx is ready to open.",
    ]);
  });
});

describe("setup problems the agent states", () => {
  test("setup-problem needs its service and whose account it is", () => {
    expect(
      saysProblem({ forPerson: "x", kind: "setup-problem", service: "Bun" })
    ).toContain("service and account");
    expect(
      saysProblem({
        forPerson: "x",
        kind: "setup-problem",
        service: "Bun",
        account: "tool",
      })
    ).toBeNull();
    expect(
      saysProblem({ forPerson: "x", kind: "steps-for-you" }, true)
    ).toContain("needs steps");
    expect(saysProblem({ forPerson: "x", kind: "steps-for-you" })).toBeNull();
  });

  test("a blocked sign-in wakes the lead never to retry or ask for codes", () => {
    const text = reportWakeText(
      "designer",
      {
        status: "blocked",
        summary: "Couldn't make the poster.",
        findings: [],
        says: says({
          forPerson: "Google needs a new sign-in.",
          kind: "setup-problem",
          ready: false,
          service: "Google",
          account: "handoff-ai-login",
        }),
      },
      []
    );
    expect(text).toContain("never retry it and never ask for codes");
  });

  test("a missing tool wakes the lead to solve it itself", () => {
    const text = reportWakeText(
      "builder",
      {
        status: "blocked",
        summary: "The video can't be cut.",
        findings: [],
        says: says({
          forPerson: "The video tool is missing.",
          kind: "setup-problem",
          ready: false,
          service: "ffmpeg",
          account: "tool",
        }),
      },
      []
    );
    expect(text).toContain("never ask the person about it");
  });

  test("a third-party account wakes the lead to ask for it in a form", () => {
    const text = reportWakeText(
      "shop",
      {
        status: "blocked",
        summary: "401 from the Shopify API.",
        findings: [],
        says: says({
          forPerson: "Your Shopify login expired.",
          kind: "setup-problem",
          ready: false,
          service: "Shopify",
          account: "third-party",
        }),
      },
      []
    );
    expect(text).toContain("person's Shopify is needed");
    expect(text).toContain("in a form");
  });

  test("words alone never make a setup problem", () => {
    const text = reportWakeText(
      "planner",
      {
        status: "done",
        summary:
          "Your event quota is 50 guests; the 401 hotel rooms are booked.",
        findings: [],
        says: says({ forPerson: "Booked the rooms." }),
      },
      []
    );
    expect(text).not.toContain("setup problem");
    expect(text).not.toContain("sign-in");
  });
});

// The website task that handed the owner a deploy guide (Netlify vs
// Cloudflare) instead of a live site.
const DEPLOY_GUIDE = `# Putting your site online
## Option 1: Netlify
1. Go to https://app.netlify.com/signup and sign up
2. Drag the site folder onto the page`;

describe("outcome over instructions", () => {
  test("steps-for-you: the agent's own steps become a checklist, at most 5", () => {
    const stated = toSays({
      forPerson: "Your site is ready to go live. Two steps only you can do.",
      kind: "steps-for-you",
      steps: [
        {
          text: "Create a free Cloudflare account",
          href: "https://dash.cloudflare.com/sign-up",
        },
        { text: "Tell me the email you used" },
      ],
    });
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: { question: "Two steps:\n1. …\n2. …", says: stated },
    });
    expect(card.status).toBe("needs-you");
    expect(card.next).toBe(
      "Your site is ready to go live. Two steps only you can do."
    );
    expect(card.steps).toEqual([
      {
        text: "Create a free Cloudflare account",
        href: "https://dash.cloudflare.com/sign-up",
      },
      { text: "Tell me the email you used" },
    ]);
    expect(card.action).toEqual({ kind: "answer", label: "I've done these" });
    expect(cardChatLine(card, "[HND-16](/threads/hnd-16)")).toBe(
      "[HND-16](/threads/hnd-16) Shop tracker for Riyadh Shop has 2 steps for you."
    );
    const many = toSays({
      forPerson: "Steps.",
      kind: "steps-for-you",
      steps: Array.from({ length: 8 }, (_, index) => ({
        text: `Step ${index + 1}`,
      })),
    });
    expect(many.steps).toHaveLength(5);
  });

  test("a worker that hands over a how-to wakes the lead to do it instead", () => {
    const guide = reportWakeText(
      "builder",
      {
        status: "done",
        summary: DEPLOY_GUIDE,
        findings: [],
        says: says({
          forPerson: "Here is how to put your site online.",
          kind: "steps-for-you",
          ready: false,
        }),
      },
      []
    );
    expect(guide).toContain(HOW_TO_NOTE);
    const live = reportWakeText(
      "builder",
      {
        status: "done",
        summary: "Published the site: https://riyadh-shop.pages.dev",
        findings: [],
        says: says({ forPerson: "Your site is live." }),
      },
      []
    );
    expect(live).not.toContain(HOW_TO_NOTE);
  });
});

describe("a new team: the answer as big as the ask", () => {
  const marketing = {
    kind: "team" as const,
    name: "Marketing",
    slug: "marketing",
    agents: [
      {
        name: "Post writer",
        purpose: "Writes this week's posts for Facebook and Instagram.",
        firstJob: "Write this week's posts",
        slug: "post-writer",
      },
      {
        name: "Designer",
        purpose: "Responsable du logo et des images.",
        firstJob: "Créer le logo",
        slug: "designer",
      },
      {
        name: "Page helper",
        purpose: "Social media",
        firstJob: "Set up your Facebook page",
        slug: "page-helper",
      },
      {
        name: "Ads helper",
        purpose: "Plans small ads.",
        firstJob: "Plan a small ad",
        slug: "ads-helper",
      },
    ],
  };

  test("the card shows each agent's own first job, at most 3, then stops", () => {
    const card = buildTaskCard({
      ...BASE,
      title: "Marketing team for the shop",
      status: "done",
      todos: [],
      teams: [marketing],
    });
    expect(card.status).toBe("ready");
    expect(card.next).toBe(
      "Your Marketing team is ready. Pick a first job for it."
    );
    expect(card.action).toBeUndefined();
    expect(card.starters).toEqual([
      "Write this week's posts",
      "Créer le logo",
      "Set up your Facebook page",
    ]);
    expect(cardChatLine(card, "[HND-14](/threads/hnd-14)")).toBe(
      "[HND-14](/threads/hnd-14) Marketing team for the shop: your Marketing team is ready."
    );
  });

  test("agents without a first job offer none", () => {
    const card = buildTaskCard({
      ...BASE,
      status: "done",
      todos: [],
      teams: [
        {
          ...marketing,
          agents: marketing.agents.map(({ firstJob: _job, ...agent }) => agent),
        },
      ],
    });
    expect(card.starters).toEqual([]);
    expect(card.action?.kind).toBe("peek");
  });
});
