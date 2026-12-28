import { describe, expect, test } from "bun:test";
import { classifyInfraIssue } from "../convex/infraIssues";
import type { TaskCardInput } from "../convex/taskCardModel";
import {
  buildOverview,
  buildTaskCard,
  cardChatLine,
  openReviewIssues,
  starterFrom,
} from "../convex/taskCardModel";
import {
  isGuideFile,
  isMostlyInstructions,
  isTechnical,
  plainLabel,
  plainText,
  yourSteps,
} from "../convex/userSummary";
import { HOW_TO_NOTE, reportWakeText } from "../convex/workerReports";

// Home chat clarity (the shop-owner feedback): what a non-technical person
// sees about their tasks is plain words, built from data, and never says
// "done" while a reviewer's issues are open.

/** The worker report that was pasted into the owner's Home chat. */
const SHOP_REPORT = [
  "Ready: tracker, guides beside it.",
  'Fixed Résumé!B20 SUMIFS(H, I, "Livré / سُلّم") so delivered repairs count.',
  "reran node dev/test.js: 14 checks pass.",
  "guide-fr.html:27 had the wrong phone format.",
  "Still NOT ready: money issues stand.",
  "Tool caps 10 findings, 500 chars each.",
  "Number is [PHONE] only.",
  "Your stock and repairs now add up by themselves every day.",
].join(" ");

const PASTE_CODE = /paste|authori[sz]ation code/iu;

describe("plainText", () => {
  test("keeps the plain sentences and drops every technical one", () => {
    const plain = plainText(SHOP_REPORT, 400);
    expect(plain).toBe(
      "Ready: tracker, guides beside it. Your stock and repairs now add up by themselves every day."
    );
    for (const leak of [
      "Résumé!B20",
      "SUMIFS",
      "node",
      "dev/test.js",
      "guide-fr.html",
      "NOT ready",
      "caps",
      "[PHONE]",
    ]) {
      expect(plain).not.toContain(leak);
    }
  });

  test("flags paths, cell refs, commands, tool names and limits", () => {
    for (const text of [
      "Saved to /Users/ziyad/Desktop/plan.md",
      "See C:\\Users\\shop\\tracker.xlsx",
      "Sheet1!A1:B9 sums it",
      "Run `npm test` first",
      "Bun is missing on your computer",
      "Limited to 500 chars each",
      "The reviewer says it is not ready",
      "Calls VLOOKUP( on the sheet",
    ]) {
      expect([text, isTechnical(text)]).toEqual([text, true]);
    }
    for (const text of [
      "Your first two weeks of posts are planned.",
      "Ten photo ideas for the shop front and the repair bench.",
      "Prices in Algerian dinars, in Arabic and French.",
    ]) {
      expect([text, isTechnical(text)]).toEqual([text, false]);
    }
  });

  test("links keep their label, mentions read as names, refs go", () => {
    expect(
      plainText(
        "[HND-14](/threads/hnd-14) @content-writer drafted [the plan](/x/plan.md).",
        200
      )
    ).toBe("Content writer drafted the plan.");
  });

  test("falls back when nothing plain is left, and clips", () => {
    expect(plainText("reran node dev/test.js", 100, "Working.")).toBe(
      "Working."
    );
    expect(plainText("a".repeat(300), 50)).toHaveLength(50);
    expect(plainLabel("Fix guide-fr.html:27", 80, "")).toBe("");
    expect(plainLabel("draft the photo list", 80)).toBe("Draft the photo list");
  });
});

describe("the status gate", () => {
  const report = (
    authorKey: string,
    at: number,
    summary: string,
    verdict: "action-needed" | "blocked" | "clear" = "clear"
  ) => ({ authorKey, at, summary, verdict, findings: [] });

  test("a reviewer's latest report that isn't a pass holds done back", () => {
    expect(
      openReviewIssues([
        report("reviewer", 1, "Looks fine."),
        report("reviewer", 2, "Still NOT ready: money issues stand."),
      ])
    ).toEqual(["reviewer"]);
    expect(
      openReviewIssues([report("qa", 1, "Two problems.", "action-needed")])
    ).toEqual(["qa"]);
  });

  test("a later pass from the same reviewer clears it", () => {
    expect(
      openReviewIssues([
        report("reviewer", 1, "Not ready yet.", "action-needed"),
        report("reviewer", 2, "All fixed, good to go."),
      ])
    ).toEqual([]);
  });
});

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

describe("the task card", () => {
  test("working: the last three done items and what's on now", () => {
    const card = buildTaskCard(BASE);
    expect(card.status).toBe("working");
    expect(card.statusLabel).toBe("Working");
    expect(card.done).toEqual([
      "Add the repairs list",
      "Write the guides in Arabic and French",
      "Check the totals",
    ]);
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

  test("done while the reviewer says not ready stays Working, never 'not ready'", () => {
    const card = buildTaskCard({
      ...BASE,
      status: "done",
      files: [TRACKER],
      reports: [
        {
          authorKey: "reviewer",
          at: 5,
          verdict: "clear",
          summary: "Still NOT ready: money issues stand.",
          findings: [],
        },
      ],
    });
    expect(card.status).toBe("working");
    expect(card.openReview).toEqual(["reviewer"]);
    expect(card.next.toLowerCase()).not.toContain("not ready");
  });

  test("a question: Needs you, in plain words, with an Answer button", () => {
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: {
        question:
          "What are the shop's address and opening hours? Fill [ADDRESS] in post 2.",
      },
    });
    expect(card.status).toBe("needs-you");
    expect(card.next).toBe("What are the shop's address and opening hours?");
    expect(card.action).toEqual({ kind: "answer", label: "Answer" });
  });

  test("a sign-in: one plain Reconnect button, no plumbing", () => {
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: { question: "Google Antigravity sign-in failed or timed out." },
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

  test("a run blocked on Google's sign-in: the same one Reconnect button", () => {
    // The typed auth failure's error line (sessions.blockFailedSession).
    const card = buildTaskCard({
      ...BASE,
      signIn:
        "Google sign-in needed. Reconnect Google in Settings > AI subscription, then continue.",
    });
    expect(card.status).toBe("needs-you");
    expect(card.action).toEqual({
      kind: "fix",
      label: "Reconnect Google",
      href: "/settings/ai-subscription",
    });
    expect(card.next).not.toMatch(PASTE_CODE);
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

  test("a technical plan item never shows", () => {
    const card = buildTaskCard({
      ...BASE,
      todos: [{ title: "Fix Résumé!B20 SUMIFS", status: "done" }],
    });
    expect(card.done).toEqual([]);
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
      ask: { question: "What's the shop's address?" },
    });
    const overview = buildOverview([tracker, marketing]);
    expect(overview.headline).toBe("2 tasks: 1 needs you, 1 is ready for you.");
    expect(overview.lines.map((line) => line.text)).toEqual([
      "Marketing for Riyadh Shop (2 agents): has a question for you.",
      "Shop tracker for Riyadh Shop (2 agents): tracker.xlsx is ready to open.",
    ]);
  });
});

describe("setup problems", () => {
  test("missing tools, sign-ins and tool limits are classified", () => {
    expect(
      classifyInfraIssue(
        "A free tool it needs, Bun, is missing on your computer. Should I have a worker install it?"
      )?.kind
    ).toBe("missing-tool");
    expect(
      classifyInfraIssue("Google Antigravity sign-in failed or timed out")
    ).toEqual({
      kind: "sign-in",
      fix: { label: "Reconnect Google", href: "/settings/ai-subscription" },
    });
    expect(
      classifyInfraIssue("The tool caps 10 findings, 500 chars each")?.kind
    ).toBe("tool-limit");
    expect(classifyInfraIssue("What are your opening hours?")).toBeNull();
    expect(
      classifyInfraIssue("Should we post in Arabic and French?")
    ).toBeNull();
  });

  test("the runtime's typed sign-in failure is a sign-in, and is never retried", () => {
    const issue = classifyInfraIssue(
      "Google sign-in needed: the agent's Google CLI isn't signed in for Handoff's agents."
    );
    expect(issue?.fix?.label).toBe("Reconnect Google");
    const text = reportWakeText(
      "designer",
      {
        status: "blocked",
        summary: "Google sign-in expired while making the poster.",
        findings: [],
      },
      []
    );
    expect(text).toContain("never retry it and never ask for codes");
  });

  test("the lead's wake text tells it to solve a setup problem itself", () => {
    const text = reportWakeText(
      "builder",
      {
        status: "blocked",
        summary: "ffmpeg is not installed, so the video can't be cut.",
        findings: [],
      },
      []
    );
    expect(text).toContain("never ask the person about it");
  });
});

// The website task that handed the owner a deploy guide (Netlify vs
// Cloudflare) instead of a live site.
const DEPLOY_GUIDE = `# Putting your site online
## Option 1: Netlify
1. Go to https://app.netlify.com/signup and sign up
2. Drag the site folder onto the page
3. Copy the link
## Option 2: Cloudflare Pages
1. Create a Cloudflare account
2. Install wrangler and run npx wrangler pages deploy site
3. Point your domain
Alternatively you could use GitHub Pages.`;

const OWNER_STEPS = `Your site is ready to go live. Two steps only you can do:
1. Create a free Cloudflare account: https://dash.cloudflare.com/sign-up
2. Tell me the email you used`;

describe("outcome over instructions", () => {
  test("a deploy guide or an option dump is flagged", () => {
    expect(isMostlyInstructions(DEPLOY_GUIDE)).toBe(true);
    expect(
      isMostlyInstructions(
        "Option A is Netlify, option B is Cloudflare. Pros and cons below."
      )
    ).toBe(true);
    expect(isGuideFile("DEPLOY.md")).toBe(true);
    expect(isGuideFile("how-to-publish.md")).toBe(true);
    expect(isGuideFile("site-preview.png")).toBe(false);
  });

  test("the result itself and a short Your steps list pass", () => {
    expect(
      isMostlyInstructions(
        "Your site is live at https://riyadh-shop.pages.dev. I put it on Cloudflare: free and fast."
      )
    ).toBe(false);
    expect(isMostlyInstructions(OWNER_STEPS)).toBe(false);
  });

  test("Your steps: one plain action each, with its link, at most 5", () => {
    expect(yourSteps(OWNER_STEPS)).toEqual([
      {
        text: "Create a free Cloudflare account.",
        href: "https://dash.cloudflare.com/sign-up",
      },
      { text: "Tell me the email you used." },
    ]);
    const many = Array.from(
      { length: 8 },
      (_, index) => `${index + 1}. Step number ${index + 1}`
    ).join("\n");
    expect(yourSteps(many)).toHaveLength(5);
    expect(yourSteps("What are your opening hours?")).toEqual([]);
  });

  test("the card turns the steps into a checklist", () => {
    const card = buildTaskCard({
      ...BASE,
      attention: "needs-you",
      ask: { question: OWNER_STEPS },
    });
    expect(card.status).toBe("needs-you");
    expect(card.next).toBe(
      "Your site is ready to go live. Two steps only you can do."
    );
    expect(card.steps).toHaveLength(2);
    expect(card.action).toEqual({ kind: "answer", label: "I've done these" });
    expect(cardChatLine(card, "[HND-16](/threads/hnd-16)")).toBe(
      "[HND-16](/threads/hnd-16) Shop tracker for Riyadh Shop has 2 steps for you."
    );
  });

  test("a worker's how-to report wakes the lead to do it instead", () => {
    const guide = reportWakeText(
      "builder",
      { status: "done", summary: DEPLOY_GUIDE, findings: [] },
      []
    );
    expect(guide).toContain(HOW_TO_NOTE);
    const file = reportWakeText(
      "builder",
      { status: "done", summary: "Wrote the guide.", findings: [] },
      [],
      [{ name: "DEPLOY.md" }]
    );
    expect(file).toContain(HOW_TO_NOTE);
    const live = reportWakeText(
      "builder",
      {
        status: "done",
        summary: "Published the site: https://riyadh-shop.pages.dev",
        findings: [],
      },
      [],
      [{ name: "home.png" }]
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
        slug: "post-writer",
      },
      {
        name: "Designer",
        purpose: "Makes a logo and images for your posts, in your colours.",
        slug: "designer",
      },
      {
        name: "Page helper",
        purpose: "Sets up your Facebook page, then keeps it tidy.",
        slug: "page-helper",
      },
      {
        name: "Ads helper",
        purpose: "Plans small ads.",
        slug: "ads-helper",
      },
    ],
  };

  test("a first job reads as a button", () => {
    expect(
      starterFrom("Writes this week's posts for Facebook and Instagram.")
    ).toBe("Write this week's posts for Facebook and Instagram");
    expect(starterFrom("Makes a logo and images for your posts.")).toBe(
      "Make a logo and images for your posts"
    );
    expect(starterFrom("Fixes typos (in posts).")).toBe("Fix typos");
    expect(starterFrom("Sets up your Facebook page, then keeps it tidy.")).toBe(
      "Set up your Facebook page"
    );
  });

  test("the card shows the team and at most 3 first jobs, then stops", () => {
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
      "Write this week's posts for Facebook and Instagram",
      "Make a logo and images for your posts",
      "Set up your Facebook page",
    ]);
    expect(cardChatLine(card, "[HND-14](/threads/hnd-14)")).toBe(
      "[HND-14](/threads/hnd-14) Marketing team for the shop: your Marketing team is ready."
    );
  });
});
