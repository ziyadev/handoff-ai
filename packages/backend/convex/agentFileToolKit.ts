import { z } from "zod";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { PATH_HELP, SKILL_TEXT_MAX } from "./agentFileModel";
import type { FileActor } from "./agentFiles";
import { MEMORY_TEXT_MAX } from "./agentMemoryModel";
import { isSkillId, MAX_QUERY_LENGTH, MIN_QUERY_LENGTH } from "./skillModel";
import type { SkillDownloadFields } from "./skills";
import { downloadSkill, searchCatalog } from "./skills";

// An agent's own files as tools (agentFileModel.ts): read, write, edit and
// delete AGENT.md, MEMORY.md, USER.md and skills/<name>/SKILL.md, find
// skills and install one from the marketplace. The orchestrator's versions
// take `agent` to change one of its own team's agents; the worker MCP
// versions (handoffTools/worker.ts) reach only the worker's own files. The
// files live in Handoff's database: never on disk.

const MARKETPLACE_HITS = 8;

const reason = z
  .string()
  .max(300)
  .describe(
    'Why, in a few words (e.g. "Dana liked the pacing of the Fern video").'
  );

const path = z.string().min(1).describe(PATH_HELP);

const agentField = {
  agent: z
    .string()
    .optional()
    .describe(
      "One of your team's agents (role slug or name) to change instead of yourself."
    ),
};

/** The orchestrator's inputs (workers' omit `agent`). */
export const fileToolSchemas = {
  read_agent_file: z.object({
    path: path.optional().describe(`Omit to list the files. ${PATH_HELP}`),
    ...agentField,
  }),
  write_agent_file: z.object({
    path,
    content: z
      .string()
      .max(SKILL_TEXT_MAX)
      .describe(
        "The whole new file. SKILL.md starts with front matter: ---\\nname: <name>\\ndescription: <when to use it>\\n---, then the steps."
      ),
    reason,
    ...agentField,
  }),
  edit_agent_file: z.object({
    path,
    find: z
      .string()
      .min(1)
      .max(SKILL_TEXT_MAX)
      .describe("Exact text now in the file (unique)."),
    replace: z.string().max(SKILL_TEXT_MAX).describe("What it becomes."),
    reason,
    ...agentField,
  }),
  delete_agent_file: z.object({
    path: path.describe(
      "MEMORY.md / USER.md (cleared), \"skills/<name>/SKILL.md\" (removes the skill) or a skill's supporting file. AGENT.md can't be deleted."
    ),
    reason,
    ...agentField,
  }),
  find_skills: z.object({
    query: z
      .string()
      .min(MIN_QUERY_LENGTH)
      .max(MAX_QUERY_LENGTH)
      .describe('What the skill should help with, e.g. "video editing".'),
  }),
  install_skill: z.object({
    skill: z
      .string()
      .min(1)
      .describe(
        "A skill id from find_skills (owner/repo/name), or the name of a skill already in this workspace."
      ),
    reason,
    ...agentField,
  }),
};

const STORED_NOTE =
  "Your files live in Handoff (not on any disk) and go into your prompt every run.";

export const FILE_TOOL_DESCRIPTIONS = {
  read_agent_file: `Read one of your own files (AGENT.md: who you are and how you work; MEMORY.md: what you learned; USER.md: what you know about the people; skills/<name>/SKILL.md), or list them. ${STORED_NOTE}`,
  write_agent_file:
    "Write one of your own files, replacing it (creates a skill when the path is a new skills/<name>/SKILL.md). Use it when people give feedback, say remember this, or tell you to update yourself: do it now, yourself. Every change is kept and people can undo it.",
  edit_agent_file:
    "Change part of one of your own files: replace an exact passage (read_agent_file first). Prefer it over write_agent_file for small changes to AGENT.md.",
  delete_agent_file:
    "Clear MEMORY.md or USER.md, remove a skill (its SKILL.md path) or a skill's supporting file. People can undo it.",
  find_skills:
    "Search the skills marketplace (skills.sh) and this workspace's skills. Returns ids for install_skill.",
  install_skill:
    "Add a marketplace or workspace skill to yourself. People can undo it.",
} as const;

/** remember / forget (agentMemories.ts): the agent's own inputs, workers' too. */
export const memoryToolSchemas = {
  remember: z.object({
    text: z
      .string()
      .min(1)
      .max(MEMORY_TEXT_MAX)
      .describe(
        'One short fact or preference in plain words, e.g. "Invoices go in /Accounting".'
      ),
    shared: z
      .boolean()
      .optional()
      .describe(
        "Agents on a team: true keeps it for the whole team, not only you."
      ),
    replaces: z
      .string()
      .optional()
      .describe(
        "To correct something you remember: its text as listed under What you remember."
      ),
  }),
  forget: z.object({
    memory: z
      .string()
      .min(1)
      .describe("Its text as listed under What you remember."),
  }),
};

export const MEMORY_TOOL_DESCRIPTIONS = {
  remember:
    "Remember a fact or preference for every future run (one per call), or correct one with replaces. It shows in the chat as Remembered: … and people can undo it. Never store secrets.",
  forget:
    "Forget one thing you remember that is wrong or no longer true. People can undo it.",
} as const;

export const TEAM_NOTE =
  " Pass agent to do this for one of your own team's agents instead.";

/** find_skills' text: workspace skills first, then the marketplace. */
export const findSkillsText = async (
  ctx: ActionCtx,
  actor: FileActor,
  query: string
): Promise<string> => {
  const [local, market] = await Promise.all([
    ctx.runQuery(internal.agentFiles.localSkills, { actor, query }),
    searchCatalog(ctx, query.trim()).catch(() => null),
  ]);
  const lines: string[] = [];
  if (local.length > 0) {
    lines.push("In this workspace:");
    for (const hit of local) {
      const on = hit.on.length ? ` (on ${hit.on.join(", ")})` : "";
      lines.push(`- ${hit.name} [${hit.id}]${on}: ${hit.description}`);
    }
  }
  if (market === null) {
    lines.push("The marketplace (skills.sh) couldn't be reached.");
  } else if (market.length > 0) {
    lines.push("Marketplace (skills.sh):");
    for (const hit of market.slice(0, MARKETPLACE_HITS)) {
      lines.push(`- ${hit.name} [${hit.id}] ${hit.installs} installs`);
    }
  }
  return lines.length > 0
    ? lines.join("\n")
    : "No skills found. You can write your own with write_agent_file at skills/<name>/SKILL.md.";
};

/** install_skill: downloads a marketplace skill the workspace doesn't have yet. */
export const installSkill = async (
  ctx: ActionCtx,
  args: {
    activityId?: Id<"threadActivities">;
    actor: FileActor;
    agent?: string;
    reason: string;
    skill: string;
  }
) => {
  const has: boolean = await ctx.runQuery(internal.agentFiles.hasSkill, {
    actor: args.actor,
    skill: args.skill,
  });
  let download: SkillDownloadFields | undefined;
  if (!has && isSkillId(args.skill.trim())) {
    download = await downloadSkill(args.skill.trim());
  }
  return await ctx.runMutation(internal.agentFiles.installForAgent, {
    actor: args.actor,
    skill: args.skill,
    reason: args.reason,
    ...(args.agent ? { agent: args.agent } : {}),
    ...(args.activityId ? { activityId: args.activityId } : {}),
    ...(download ? { download, name: download.slug } : {}),
  });
};
