import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import type { FileActor } from "./agentFiles";
import {
  FILE_TOOL_DESCRIPTIONS,
  fileToolSchemas,
  findSkillsText,
  installSkill,
  MEMORY_TOOL_DESCRIPTIONS,
  memoryToolSchemas,
  TEAM_NOTE,
} from "./agentFileToolKit";
import type { ToolScope } from "./orchestratorTools";
import { toolErrorMessage } from "./orchestratorTools";

// The orchestrator's file tools for a turn (agentFileToolKit.ts has the
// shared inputs and the worker MCP versions use them too).

const LEAD_KEY = "handoff";

/** The orchestrator's file tools for one turn. */
export const buildFileTools = (ctx: ActionCtx, scope: ToolScope): ToolSet => {
  const actor: FileActor = {
    kind: "orchestrator",
    threadId: scope.threadId,
    ...(scope.agentKey === undefined ? {} : { agentKey: scope.agentKey }),
    actorKey: scope.agentKey ?? scope.speakerKey ?? scope.selfKey ?? LEAD_KEY,
  };
  const schemas = fileToolSchemas;
  const lineId = () =>
    scope.turn.selfUpdateLineId
      ? { activityId: scope.turn.selfUpdateLineId }
      : {};
  /** Runs a change; notes the line and the action; errors come back as text. */
  const change = async (
    name: string,
    run: () => Promise<{
      activityId: Id<"threadActivities"> | null;
      note: string;
    }>
  ): Promise<string> => {
    scope.turn.toolCalls.push(name);
    try {
      const result = await run();
      if (result.activityId) {
        scope.turn.selfUpdateLineId = result.activityId;
        scope.turn.actions.push(result.note);
      }
      return result.note;
    } catch (error) {
      return `Refused: ${toolErrorMessage(error)}`;
    }
  };
  /** A memory change: its own "Remembered: …" line, not the turn's file line. */
  const memory = async (
    name: string,
    run: () => Promise<{
      activityId: Id<"threadActivities"> | null;
      note: string;
    }>
  ): Promise<string> => {
    scope.turn.toolCalls.push(name);
    try {
      const result = await run();
      if (result.activityId) {
        scope.turn.actions.push(result.note);
      }
      return result.note;
    } catch (error) {
      return `Refused: ${toolErrorMessage(error)}`;
    }
  };
  return {
    remember: aiTool({
      description: MEMORY_TOOL_DESCRIPTIONS.remember,
      inputSchema: memoryToolSchemas.remember,
      execute: async (input) =>
        await memory("remember", () =>
          ctx.runMutation(internal.agentMemories.rememberForAgent, {
            actor,
            text: input.text,
            ...(input.shared === undefined ? {} : { shared: input.shared }),
            ...(input.replaces ? { replaces: input.replaces } : {}),
          })
        ),
    }),
    forget: aiTool({
      description: MEMORY_TOOL_DESCRIPTIONS.forget,
      inputSchema: memoryToolSchemas.forget,
      execute: async (input) =>
        await memory("forget", () =>
          ctx.runMutation(internal.agentMemories.forgetForAgent, {
            actor,
            memory: input.memory,
          })
        ),
    }),
    read_agent_file: aiTool({
      description: FILE_TOOL_DESCRIPTIONS.read_agent_file + TEAM_NOTE,
      inputSchema: schemas.read_agent_file,
      execute: async (input) => {
        scope.turn.toolCalls.push("read_agent_file");
        try {
          return await ctx.runQuery(internal.agentFiles.readForAgent, {
            actor,
            ...(input.path ? { path: input.path } : {}),
            ...(input.agent ? { agent: input.agent } : {}),
          });
        } catch (error) {
          return `Refused: ${toolErrorMessage(error)}`;
        }
      },
    }),
    write_agent_file: aiTool({
      description: FILE_TOOL_DESCRIPTIONS.write_agent_file + TEAM_NOTE,
      inputSchema: schemas.write_agent_file,
      execute: async (input) =>
        await change("write_agent_file", () =>
          ctx.runMutation(internal.agentFiles.writeForAgent, {
            actor,
            ...lineId(),
            path: input.path,
            content: input.content,
            reason: input.reason,
            ...(input.agent ? { agent: input.agent } : {}),
          })
        ),
    }),
    edit_agent_file: aiTool({
      description: FILE_TOOL_DESCRIPTIONS.edit_agent_file + TEAM_NOTE,
      inputSchema: schemas.edit_agent_file,
      execute: async (input) =>
        await change("edit_agent_file", () =>
          ctx.runMutation(internal.agentFiles.editForAgent, {
            actor,
            ...lineId(),
            path: input.path,
            find: input.find,
            replace: input.replace,
            reason: input.reason,
            ...(input.agent ? { agent: input.agent } : {}),
          })
        ),
    }),
    delete_agent_file: aiTool({
      description: FILE_TOOL_DESCRIPTIONS.delete_agent_file + TEAM_NOTE,
      inputSchema: schemas.delete_agent_file,
      execute: async (input) =>
        await change("delete_agent_file", () =>
          ctx.runMutation(internal.agentFiles.deleteForAgent, {
            actor,
            ...lineId(),
            path: input.path,
            reason: input.reason,
            ...(input.agent ? { agent: input.agent } : {}),
          })
        ),
    }),
    find_skills: aiTool({
      description: FILE_TOOL_DESCRIPTIONS.find_skills,
      inputSchema: schemas.find_skills,
      execute: async ({ query }) => {
        scope.turn.toolCalls.push("find_skills");
        try {
          return await findSkillsText(ctx, actor, query);
        } catch (error) {
          return `Refused: ${toolErrorMessage(error)}`;
        }
      },
    }),
    install_skill: aiTool({
      description: FILE_TOOL_DESCRIPTIONS.install_skill + TEAM_NOTE,
      inputSchema: schemas.install_skill,
      execute: async (input) =>
        await change("install_skill", () =>
          installSkill(ctx, {
            actor,
            ...lineId(),
            skill: input.skill,
            reason: input.reason,
            ...(input.agent ? { agent: input.agent } : {}),
          })
        ),
    }),
  };
};
