import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { TeamTemplateId } from "./teamTemplateModel";
import {
  LEAD_BASE,
  TEAM_TEMPLATE_IDS,
  TEAM_TEMPLATES,
} from "./teamTemplateModel";

// "Create a team by describing the job" (teamDraft.ts): one sentence in, an
// editable draft team out (a name, what it owns, two to four agents with
// plain-language instructions). The model writes the draft as JSON; when no
// model answers, or its answer doesn't parse, the closest starter team
// (teamTemplateModel.ts) fills in. Pure module: the web app imports the
// limits and types for the preview.

export const DRAFT_DESCRIPTION_MAX = 600;
export const DRAFT_NAME_MAX = 60;
export const DRAFT_PURPOSE_MAX = 200;
export const DRAFT_INSTRUCTIONS_MAX = 2000;
export const DRAFT_CHARTER_MAX = 600;
export const DRAFT_AGENTS_MIN = 1;
export const DRAFT_AGENTS_MAX = 6;
/** What the model is asked for (the preview allows up to the max). */
const DRAFT_AGENTS_ASKED = "two to four";

export const draftAgentValidator = v.object({
  name: v.string(),
  purpose: v.string(),
  instructions: v.string(),
  /** Writes or changes files (else it only reads and researches). */
  makesFiles: v.boolean(),
});
export type DraftAgent = Infer<typeof draftAgentValidator>;

export const teamDraftValidator = v.object({
  name: v.string(),
  charter: v.string(),
  agents: v.array(draftAgentValidator),
  /** The starter team it came from, when the model didn't answer. */
  template: v.optional(v.string()),
});
export type TeamDraft = Infer<typeof teamDraftValidator>;

/** The draft prompt; the desktop e2e's fake model recognizes it by this. */
export const DRAFT_SYSTEM_PROMPT = `You design small teams of AI agents for a company. The person describes a job in a sentence. Reply with only a JSON object, no prose and no code fence:
{"name": "...", "charter": "...", "agents": [{"name": "...", "purpose": "...", "instructions": "...", "makesFiles": true}]}
- name: 1 to 4 words naming the team after the work (e.g. "Customer support").
- charter: two sentences on what the team owns and how it works. The team's lead plans the work, hands each step to an agent, checks the result and asks a person before anything is sent, published or paid.
- agents: ${DRAFT_AGENTS_ASKED} agents, each doing one clear part of the job, one of them checking the others' work. name: 1 to 3 words, a job title. purpose: one sentence. instructions: 3 to 5 short sentences in plain words, saying how to do the job well, what to deliver and what never to do. makesFiles: true when it writes documents, drafts or other files, false when it only reads, researches or checks.
Use the person's own words for their work. No software terms unless the job is software. Write in the language the person wrote in.`;

/** The "Write it for me" prompt: one sentence to an agent's instructions. */
export const INSTRUCTIONS_SYSTEM_PROMPT = `You write instructions for one AI agent on a company's team. The person gives the agent's name and a sentence on what it should do. Reply with only the instructions: 4 to 6 short sentences in plain words, written to the agent ("You ..."). Say what it does, how to do it well, what it delivers, and what it must never do without asking a person (sending, publishing, spending, deleting). No headings, no lists, no preamble. Write in the language the person wrote in.`;

const WHITESPACE = /\s+/gu;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/u;
const CODE_FENCE = /^```(?:json)?\s*|\s*```$/gu;
const WORD = /[\p{L}\p{N}]+/gu;
const ANSWER_PREFIX = /^(?:instructions|here are[^:]*)\s*:\s*/iu;

const clean = (value: unknown, max: number): string =>
  typeof value === "string"
    ? value.replace(WHITESPACE, " ").trim().slice(0, max).trim()
    : "";

/** Instructions keep their line breaks; only the length is capped. */
const cleanBlock = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max).trim() : "";

const parseAgent = (value: unknown): DraftAgent | null => {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const item = value as Record<string, unknown>;
  const name = clean(item.name, DRAFT_NAME_MAX);
  const purpose = clean(item.purpose, DRAFT_PURPOSE_MAX);
  const instructions = cleanBlock(item.instructions, DRAFT_INSTRUCTIONS_MAX);
  if (!(name && purpose && instructions)) {
    return null;
  }
  return { name, purpose, instructions, makesFiles: item.makesFiles === true };
};

/** The JSON object in a model answer (it may wrap it in a fence or prose). */
const jsonObjectIn = (text: string): unknown => {
  const trimmed = text.trim().replace(CODE_FENCE, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }
  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
};

/** A model answer -> a draft team, or null when it isn't usable. */
export const parseDraft = (text: string): TeamDraft | null => {
  const value = jsonObjectIn(text);
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const item = value as Record<string, unknown>;
  const name = clean(item.name, DRAFT_NAME_MAX);
  const charter = clean(item.charter, DRAFT_CHARTER_MAX);
  const rawAgents = Array.isArray(item.agents) ? item.agents : [];
  const seen = new Set<string>();
  const agents: DraftAgent[] = [];
  for (const raw of rawAgents) {
    const agent = parseAgent(raw);
    const key = agent?.name.toLowerCase();
    if (agent && key && !seen.has(key)) {
      seen.add(key);
      agents.push(agent);
    }
  }
  if (!name || agents.length < DRAFT_AGENTS_MIN) {
    return null;
  }
  return {
    name,
    charter: charter || LEAD_BASE,
    agents: agents.slice(0, DRAFT_AGENTS_MAX),
  };
};

/** Words that point at a starter team (lowercase, whole words). */
const TEMPLATE_WORDS: Readonly<Record<TeamTemplateId, readonly string[]>> = {
  support: [
    "support",
    "customer",
    "customers",
    "ticket",
    "tickets",
    "helpdesk",
    "complaint",
    "complaints",
    "refund",
    "refunds",
    "inbox",
    "faq",
  ],
  marketing: [
    "marketing",
    "content",
    "blog",
    "newsletter",
    "social",
    "post",
    "posts",
    "campaign",
    "campaigns",
    "brand",
    "seo",
    "copy",
  ],
  sales: [
    "sales",
    "lead",
    "leads",
    "prospect",
    "prospects",
    "outreach",
    "pipeline",
    "crm",
    "deal",
    "deals",
    "accounts",
  ],
  operations: [
    "operations",
    "ops",
    "admin",
    "office",
    "process",
    "processes",
    "scheduling",
    "vendors",
    "onboarding",
    "hr",
    "hiring",
    "recruiting",
  ],
  finance: [
    "finance",
    "invoice",
    "invoices",
    "accounting",
    "bookkeeping",
    "budget",
    "expenses",
    "report",
    "reports",
    "revenue",
    "payroll",
  ],
  research: [
    "research",
    "market",
    "competitors",
    "competitor",
    "analysis",
    "study",
    "survey",
    "trends",
    "sources",
  ],
  video: [
    "video",
    "videos",
    "youtube",
    "film",
    "edit",
    "editing",
    "script",
    "scripts",
    "reel",
    "reels",
    "animation",
    "podcast",
  ],
  software: [
    "software",
    "code",
    "coding",
    "app",
    "bug",
    "bugs",
    "feature",
    "features",
    "api",
    "website",
    "frontend",
    "backend",
  ],
};

/** The starter team a description sounds most like, if any. */
export const matchTemplate = (
  description: string
): TeamTemplateId | undefined => {
  const words = new Set(
    (description.toLowerCase().match(WORD) ?? []).map((word) => word)
  );
  let best: TeamTemplateId | undefined;
  let bestScore = 0;
  for (const id of TEAM_TEMPLATE_IDS) {
    const score = TEMPLATE_WORDS[id].filter((word) => words.has(word)).length;
    if (score > bestScore) {
      best = id;
      bestScore = score;
    }
  }
  return best;
};

/** A starter team as a draft (the software one has its own seed roles). */
export const templateDraft = (
  id: TeamTemplateId,
  roles: readonly {
    instructions: string;
    name: string;
    permission: string;
    purpose: string;
  }[]
): TeamDraft => {
  const template = TEAM_TEMPLATES[id];
  return {
    name: template.label,
    charter: template.lead.charter,
    agents: roles.map((role) => ({
      name: role.name,
      purpose: role.purpose,
      instructions: role.instructions,
      makesFiles: role.permission !== "read-only",
    })),
    template: id,
  };
};

/** A team name from the description's first words ("Handle our invoices"). */
const nameFrom = (description: string): string => {
  const words = description.replace(WHITESPACE, " ").trim().split(" ");
  const short = words.slice(0, 4).join(" ").replace(TRAILING_PUNCTUATION, "");
  if (!short) {
    return "New team";
  }
  return `${short.charAt(0).toUpperCase()}${short.slice(1)}`.slice(
    0,
    DRAFT_NAME_MAX
  );
};

/** With no matching starter: someone who looks into it, makes it, checks it. */
export const genericDraft = (description: string): TeamDraft => {
  const job = clean(description, DRAFT_PURPOSE_MAX) || "the team's work";
  return {
    name: nameFrom(description),
    charter: `${LEAD_BASE} Focus: ${job}`,
    agents: [
      {
        name: "Researcher",
        purpose: "Finds what the work needs: facts, examples and sources.",
        instructions:
          "Find what the task needs before anyone starts: facts, examples, past work and sources. Say where each thing came from, and what you couldn't find. Never change or send anything.",
        makesFiles: false,
      },
      {
        name: "Maker",
        purpose: "Does the work itself and delivers it as files.",
        instructions:
          "Do the task the way the brief asks and deliver it as files with clear names. Keep it as simple as the job allows. Note anything you assumed so a person can check it. Never send, publish or pay for anything.",
        makesFiles: true,
      },
      {
        name: "Checker",
        purpose: "Checks the work against the brief before it goes out.",
        instructions:
          "Check the work against the brief: is everything asked for there, correct and clear? List each problem with where it is and how to fix it. Say plainly when it's ready. Never change the work yourself.",
        makesFiles: false,
      },
    ],
  };
};

/** "Write it for me" without a model: the sentence, framed as instructions. */
export const fallbackInstructions = (
  name: string,
  sentence: string
): string => {
  const job = clean(sentence, DRAFT_PURPOSE_MAX).replace(
    TRAILING_PUNCTUATION,
    ""
  );
  const who = clean(name, DRAFT_NAME_MAX) || "this agent";
  const lines = [
    job ? `You are ${who}. Your job: ${job}.` : `You are ${who}.`,
    "Read the task and everything it points to before you start, and ask the lead when something important is unclear.",
    "Deliver your work as files with clear names, and say in your report what you made and what you assumed.",
    "Never send, publish, spend or delete anything without a person's yes.",
  ];
  return lines.join(" ");
};

/** A model answer -> instructions, or "" when it isn't usable. */
export const cleanInstructions = (answer: string): string => {
  const text = answer.trim().replace(CODE_FENCE, "").replace(ANSWER_PREFIX, "");
  return text.length < 20 ? "" : text.slice(0, DRAFT_INSTRUCTIONS_MAX).trim();
};

/** Words that say an agent works on the web (`wantsBrowser`). */
const WEB_WORK =
  /\b(?:research\w*|web\s?sites?|websites?|online|internet|brows\w*|social|instagram|facebook|linkedin|tiktok|youtube|twitter|competitors?|seo|google|search(?:es|ing)?|look(?:s|ing)? up|sources?)\b/iu;

/**
 * A new agent gets the web browser when what it does is web work
 * (researching, social media, competitors). Off otherwise; editable later.
 */
export const wantsBrowser = (text: string): boolean => WEB_WORK.test(text);
