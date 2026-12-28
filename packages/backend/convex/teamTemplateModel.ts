import type { Infer } from "convex/values";
import { v } from "convex/values";
import { DEFAULT_ASK_FIRST } from "./askFirst";
import type { ContainerSize } from "./containerSizes";
import type { RolePermission } from "./teamModel";

// Starter teams for different kinds of work (onboarding's "What kind of
// work?", teamTemplates.apply). Each one sets the lead's charter and adds two
// or three agents with plain-language instructions. Pure module: the web
// app imports it for the cards and the Home suggestions.

export const TEAM_TEMPLATE_IDS = [
  "support",
  "marketing",
  "sales",
  "operations",
  "finance",
  "research",
  "video",
  "software",
] as const;
export type TeamTemplateId = (typeof TEAM_TEMPLATE_IDS)[number];

export const teamTemplateIdValidator = v.union(
  v.literal("support"),
  v.literal("marketing"),
  v.literal("sales"),
  v.literal("operations"),
  v.literal("finance"),
  v.literal("research"),
  v.literal("video"),
  v.literal("software")
);
export type TeamTemplateIdInput = Infer<typeof teamTemplateIdValidator>;

export interface TemplateRole {
  askFirst: string[];
  /** Its agents may use the web browser (desktop; research and marketing). */
  browser?: boolean;
  containerSize: ContainerSize;
  instructions: string;
  integrationIds: string[];
  name: string;
  permission: RolePermission;
  purpose: string;
  slug: string;
}

/** The role with the web browser on (research and marketing work online). */
const browsing = (role: TemplateRole): TemplateRole => ({
  ...role,
  browser: true,
});

/** A Home suggestion for this kind of work (fills the composer). */
export interface TemplateStarter {
  detail: string;
  text: string;
  title: string;
}

export interface TeamTemplate {
  /** One line on the onboarding card. */
  blurb: string;
  id: TeamTemplateId;
  label: string;
  lead: { charter: string; scope: string[] };
  /** Software only: the default seed's roles (teamSeed.seedRoles). */
  roles: readonly TemplateRole[];
  starters: readonly TemplateStarter[];
}

const reader = (
  slug: string,
  name: string,
  purpose: string,
  instructions: string
): TemplateRole => ({
  slug,
  name,
  purpose,
  instructions,
  permission: "read-only",
  containerSize: "basic",
  askFirst: [...DEFAULT_ASK_FIRST],
  integrationIds: [],
});

const maker = (
  slug: string,
  name: string,
  purpose: string,
  instructions: string
): TemplateRole => ({
  ...reader(slug, name, purpose, instructions),
  permission: "edit-code",
  containerSize: "standard-1",
});

/**
 * How every lead works, before its template's own focus (also the default
 * seed's charter: teamSeed.ts).
 */
export const LEAD_BASE =
  "Takes every request, plans the work and hands each step to the right agent. Checks what comes back before calling it done, asks a person before anything is sent, published or paid, and is always the one who talks to people.";

/** The software lead's charter. */
export const SOFTWARE_LEAD_CHARTER =
  "Triages every request, opens the thread, plans the work and delegates it. Checks what comes back before calling it done, and asks a person before anything ships. Always the one who talks to people.";

/** What older workspaces were seeded with, before templates. */
const LEGACY_SEED_CHARTER =
  "Triages every request, opens the thread, plans the work and delegates it. Reviews what comes back and owns the final merge. Always the one who talks to people.";

/** The charters a lead had when nobody edited it (safe to replace). */
export const SEEDED_LEAD_CHARTERS: readonly string[] = [
  LEGACY_SEED_CHARTER,
  SOFTWARE_LEAD_CHARTER,
  LEAD_BASE,
];

export const TEAM_TEMPLATES: Readonly<Record<TeamTemplateId, TeamTemplate>> = {
  support: {
    id: "support",
    label: "Customer support",
    blurb: "Sort incoming questions and draft replies in your voice.",
    lead: {
      charter: `${LEAD_BASE} Focus: customer questions and complaints, answered quickly, kindly and by the book.`,
      scope: ["Customer questions", "Replies", "Help articles"],
    },
    roles: [
      reader(
        "triage",
        "Triage",
        "Reads new customer messages, sorts them by topic and urgency, and finds what we know about the customer.",
        "Read each message in full. Say what the customer wants, how urgent it is (urgent, normal or low) and why, and anything you found about them (earlier conversations, orders, plan). Flag refunds, angry customers and anything legal or about safety. Never reply to a customer yourself."
      ),
      maker(
        "reply-writer",
        "Reply writer",
        "Drafts clear, friendly replies that follow your policies.",
        "Answer the customer's actual question first, in plain and warm language. Follow the company's policies and tone; when no policy covers it, say so instead of inventing one. Never promise refunds, dates or exceptions a person hasn't approved. Save each draft as its own file named after the customer, and don't send anything."
      ),
      maker(
        "help-writer",
        "Help article writer",
        "Turns questions that keep coming back into short help-center articles.",
        "Write for a customer who is in a hurry: a clear title, the answer in the first lines, then numbered steps. Use the words customers use, not internal names. Link related articles and note anything you weren't sure about for a person to check."
      ),
    ],
    starters: [
      {
        title: "Draft replies to new questions",
        detail: "Paste them in, get drafts back",
        text: "Here are customer messages that need replies. Sort them by urgency and draft a reply to each: ",
      },
      {
        title: "Turn common questions into articles",
        detail: "Grow the help center",
        text: "Write help-center articles for the questions customers ask us most: ",
      },
      {
        title: "Summarize this week's complaints",
        detail: "Spot what keeps going wrong",
        text: "Summarize the main complaints from these customer conversations and what we could fix: ",
      },
    ],
  },
  marketing: {
    id: "marketing",
    label: "Marketing content",
    blurb: "Research, write and polish posts, emails and campaigns.",
    lead: {
      charter: `${LEAD_BASE} Focus: content that sounds like the brand, gets the facts right and is ready to publish.`,
      scope: ["Blog posts", "Emails", "Social posts", "Campaigns"],
    },
    roles: [
      reader(
        "content-researcher",
        "Content researcher",
        "Finds facts, audience questions, examples and what competitors say.",
        "Gather what a writer needs: the key facts with sources, what the audience asks about the topic, good examples and how competitors talk about it. Quote numbers only with a source link. Report a short brief, not a draft."
      ),
      maker(
        "copywriter",
        "Copywriter",
        "Writes blog posts, emails, landing pages and social posts in the brand's voice.",
        "Write for the audience and goal in the brief, in the brand's voice. Lead with the benefit, keep sentences short and end with one clear call to action. Save each piece as its own file, with two or three headline options at the top. Never publish or schedule anything."
      ),
      reader(
        "editor",
        "Editor",
        "Checks drafts for facts, tone, claims and typos before anything goes out.",
        "Read the draft against the original request and the brand voice. Flag every claim without a source, anything that could be misleading or off-brand, and spelling or grammar mistakes, each with the line it's on. Say clearly whether it's ready to publish."
      ),
    ].map(browsing),
    starters: [
      {
        title: "Write a blog post",
        detail: "Researched, drafted and edited",
        text: "Write a blog post about ",
      },
      {
        title: "Plan a month of social posts",
        detail: "A calendar with drafts",
        text: "Plan a month of social media posts for ",
      },
      {
        title: "Draft a launch email",
        detail: "Subject lines included",
        text: "Draft a launch email announcing ",
      },
    ],
  },
  sales: {
    id: "sales",
    label: "Sales research & outreach",
    blurb: "Research prospects and draft personal outreach to review.",
    lead: {
      charter: `${LEAD_BASE} Focus: well-researched prospects and personal outreach a salesperson can send with confidence.`,
      scope: ["Prospect research", "Outreach drafts", "Account notes"],
    },
    roles: [
      reader(
        "prospect-researcher",
        "Prospect researcher",
        "Researches companies and contacts: what they do, recent news and why we might help.",
        "For each company, find what they do, their size, recent news and the people likely to buy, with links to your sources. Say why we might be a fit and what to avoid. Only use public information, and never guess an email address."
      ),
      maker(
        "outreach-writer",
        "Outreach writer",
        "Drafts short, personal outreach emails and follow-ups.",
        "Write short emails (under 120 words) that open with something specific about the prospect, say one clear reason to talk and end with an easy ask. Write a follow-up for each. Save the drafts in one file per prospect and never send anything."
      ),
      maker(
        "account-notes",
        "Account notes",
        "Turns call notes and emails into clear account summaries and next steps.",
        "Summarize where the deal stands, who is involved, what they care about, open questions and the next step with a date. Keep it to what the notes say; mark anything you're inferring."
      ),
    ],
    starters: [
      {
        title: "Research a list of prospects",
        detail: "Fit, news and contacts",
        text: "Research these companies as sales prospects and tell me which fit best: ",
      },
      {
        title: "Draft outreach emails",
        detail: "Personal, ready to review",
        text: "Draft personal outreach emails, with a follow-up each, for ",
      },
      {
        title: "Prepare me for a sales call",
        detail: "A one-page brief",
        text: "Prepare a one-page brief for my call with ",
      },
    ],
  },
  operations: {
    id: "operations",
    label: "Operations & admin",
    blurb: "Checklists, schedules, tidy spreadsheets and documents.",
    lead: {
      charter: `${LEAD_BASE} Focus: the everyday admin done right, written down so anyone can repeat it.`,
      scope: ["Processes", "Schedules", "Spreadsheets", "Documents"],
    },
    roles: [
      maker(
        "coordinator",
        "Ops coordinator",
        "Writes checklists, schedules, process documents and plans.",
        "Write things people can follow without asking: numbered steps, who does each one and by when. Keep documents short and up to date, and list open questions at the end instead of guessing."
      ),
      maker(
        "data-clerk",
        "Data clerk",
        "Tidies spreadsheets, compiles lists and matches records.",
        "Work on a copy and never delete the original data. Fix formats, remove duplicates and fill gaps only from the sources given. At the end, say what you changed, how many rows, and anything that didn't match."
      ),
      reader(
        "checker",
        "Checker",
        "Double-checks the work against the request before it's used.",
        "Compare the result with the original request line by line. Report anything missing, wrong or inconsistent, with where it is. Don't change the work yourself."
      ),
    ],
    starters: [
      {
        title: "Write a process checklist",
        detail: "Steps anyone can follow",
        text: "Write a step-by-step checklist for ",
      },
      {
        title: "Clean up a spreadsheet",
        detail: "Duplicates, formats, gaps",
        text: "Clean up this spreadsheet: remove duplicates, fix formats and tell me what didn't match. ",
      },
      {
        title: "Plan an event or schedule",
        detail: "Timeline and owners",
        text: "Make a plan with a timeline and owners for ",
      },
    ],
  },
  finance: {
    id: "finance",
    label: "Finance reporting",
    blurb: "Categorize, reconcile and turn numbers into clear reports.",
    lead: {
      charter: `${LEAD_BASE} Focus: numbers that add up, every figure traceable to its source. Never moves money.`,
      scope: ["Bookkeeping", "Reconciliation", "Reports"],
    },
    roles: [
      maker(
        "bookkeeper",
        "Bookkeeping assistant",
        "Categorizes transactions and reconciles statements against the books.",
        "Work on copies of the files. Categorize each transaction with the chart of accounts given, reconcile totals against the statements, and list everything that doesn't match or looks unusual. Never pay, transfer or approve anything."
      ),
      maker(
        "financial-analyst",
        "Financial analyst",
        "Builds monthly reports, variances and charts from the numbers.",
        "Build the report the request asks for: totals, changes against last period and budget, and a few plain sentences on what moved and why. Every figure must trace back to a source file; show your formulas."
      ),
      reader(
        "numbers-checker",
        "Numbers checker",
        "Re-checks totals, formulas and sources before a report goes out.",
        "Recompute the key totals independently and check formulas, signs, periods and currencies. Report each problem with where it is and the correct figure. Say clearly whether the report is safe to share."
      ),
    ],
    starters: [
      {
        title: "Build the monthly report",
        detail: "Totals, changes and why",
        text: "Build this month's finance report from these files: ",
      },
      {
        title: "Reconcile a statement",
        detail: "Find what doesn't match",
        text: "Reconcile this bank statement against our records and list what doesn't match: ",
      },
      {
        title: "Categorize expenses",
        detail: "Ready for the books",
        text: "Categorize these expenses and flag anything unusual: ",
      },
    ],
  },
  research: {
    id: "research",
    label: "Research",
    blurb: "Dig into questions and get sourced, checked answers.",
    lead: {
      charter: `${LEAD_BASE} Focus: answers backed by sources, with what is known and what isn't said plainly.`,
      scope: ["Desk research", "Analysis", "Reports"],
    },
    roles: [
      maker(
        "researcher",
        "Researcher",
        "Finds and reads sources and writes up what they say.",
        "Search widely, prefer primary sources and link every claim. Separate what the sources say from your own reading of them. Write findings as a short report with the answer first, then the evidence."
      ),
      maker(
        "analyst",
        "Analyst",
        "Compares options, crunches the numbers and makes a recommendation.",
        "Lay the options side by side with the criteria that matter, show the numbers behind any comparison, and end with a clear recommendation and its main risk."
      ),
      reader(
        "fact-checker",
        "Fact checker",
        "Checks every claim and source before a report is shared.",
        "Open each source and check it says what the report claims, is recent enough and is trustworthy. Report each problem with the claim and a better source if you found one."
      ),
    ].map(browsing),
    starters: [
      {
        title: "Research a topic",
        detail: "Key points with sources",
        text: "Research this and give me the key points with sources: ",
      },
      {
        title: "Compare options",
        detail: "A table and a recommendation",
        text: "Compare these options and recommend one: ",
      },
      {
        title: "Size a market",
        detail: "Numbers you can check",
        text: "Estimate the market size, with sources, for ",
      },
    ],
  },
  video: {
    id: "video",
    label: "Video production",
    blurb: "From script to edited, captioned video.",
    lead: {
      charter: `${LEAD_BASE} Focus: videos that match the brief, from script to the final render.`,
      scope: ["Scripts", "Editing", "Captions", "Thumbnails"],
    },
    roles: [
      maker(
        "scriptwriter",
        "Scriptwriter",
        "Writes scripts, shot lists and voice-over text.",
        "Write for the length and audience in the brief: a strong first five seconds, one idea per scene and a clear ending. Deliver the script with timings and a shot list, in one file."
      ),
      maker(
        "video-editor",
        "Video editor",
        "Cuts, assembles, captions and renders the video.",
        "Work from the script and the footage given. Keep the original files untouched, render to a new file, and add captions. Link the finished video and say its length, size and format."
      ),
      reader(
        "video-reviewer",
        "Video reviewer",
        "Watches the result against the brief before it's shared.",
        "Check the video against the brief and script: length, message, captions, audio levels and anything that looks or sounds wrong, with timestamps. Say clearly whether it's ready."
      ),
    ],
    starters: [
      {
        title: "Write a video script",
        detail: "Timed, with a shot list",
        text: "Write a script with a shot list for a short video about ",
      },
      {
        title: "Edit my footage",
        detail: "Cut, captioned, rendered",
        text: "Edit the footage in this folder into a short video with captions: ",
      },
      {
        title: "Ideas for the next videos",
        detail: "Titles and hooks",
        text: "Suggest ten video ideas with titles and opening hooks for ",
      },
    ],
  },
  software: {
    id: "software",
    label: "Software development",
    blurb: "Investigate, fix and review code in your repositories.",
    lead: {
      charter: SOFTWARE_LEAD_CHARTER,
      scope: ["Triage", "Planning", "Review"],
    },
    // The default seed's roles (teamSeed.ts fills them in).
    roles: [],
    starters: [
      {
        title: "Fix a bug",
        detail: "Describe it, Handoff hands it off",
        text: "There's a bug I want fixed: ",
      },
      {
        title: "Plan a feature",
        detail: "Think it through together",
        text: "Help me plan a feature: ",
      },
      {
        title: "Explain a folder",
        detail: "Get the lay of a project",
        text: "Take a look at my project folder and tell me how it's put together.",
      },
    ],
  },
};

export const isTeamTemplateId = (value: unknown): value is TeamTemplateId =>
  typeof value === "string" &&
  (TEAM_TEMPLATE_IDS as readonly string[]).includes(value);
