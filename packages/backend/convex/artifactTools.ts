import type { ToolSet } from "ai";
import { tool as aiTool } from "ai";
import type { ActionCtx } from "./_generated/server";
import type { ArtifactActor, ArtifactToolName, Input } from "./artifactCalls";
import { artifactCalls } from "./artifactCalls";
import {
  ARTIFACT_TOOL_ACTIVITY,
  ARTIFACT_TOOL_DESCRIPTIONS,
  artifactToolSchemas,
} from "./artifactToolKit";
import type { ToolScope } from "./orchestratorTools";
import { postAuthorOf, toolErrorMessage } from "./orchestratorTools";

// The artifact, app and UI-block tools: create_artifact, update_artifact,
// read_artifact, query_artifact_rows, create_app, list_app_templates,
// update_app, write_app_records and show_ui. `artifactCalls` runs them
// for any agent (the orchestrator's tools below; the worker MCP tools in
// handoffTools/worker.ts call it too); artifactToolKit.ts has the inputs.

/** The orchestrator's artifact tools for one turn. */
export const buildArtifactTools = (
  ctx: ActionCtx,
  scope: ToolScope
): ToolSet => {
  const actor: ArtifactActor = {
    threadId: scope.threadId,
    ...(postAuthorOf(scope) === undefined
      ? {}
      : { authorKey: postAuthorOf(scope) }),
  };
  const calls = artifactCalls(ctx, actor, () => scope.turn.posted > 0);
  const run =
    <Name extends ArtifactToolName>(
      name: Name,
      made?: (result: unknown) => string | null
    ) =>
    async (input: Input<Name>) => {
      scope.turn.toolCalls.push(name);
      try {
        const result: unknown = await (
          calls[name] as (value: Input<Name>) => Promise<unknown>
        )(input);
        const action = made?.(result);
        if (action) {
          // A turn that made something but said nothing still posts a line
          // (orchestratorAgent actionNote), and the chip rides on it.
          scope.turn.actions.push(action);
        }
        return result;
      } catch (error) {
        return `Refused: ${toolErrorMessage(error)}`;
      }
    };
  const madeLine = (verb: string) => (result: unknown) =>
    result && typeof result === "object" && "title" in result
      ? `${verb} "${String(result.title)}".`
      : null;
  return {
    create_artifact: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.create_artifact,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.create_artifact },
      inputSchema: artifactToolSchemas.create_artifact,
      execute: run("create_artifact", madeLine("Made")),
    }),
    update_artifact: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.update_artifact,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.update_artifact },
      inputSchema: artifactToolSchemas.update_artifact,
      execute: run("update_artifact", madeLine("Updated")),
    }),
    read_artifact: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.read_artifact,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.read_artifact },
      inputSchema: artifactToolSchemas.read_artifact,
      execute: run("read_artifact"),
    }),
    query_artifact_rows: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.query_artifact_rows,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.query_artifact_rows },
      inputSchema: artifactToolSchemas.query_artifact_rows,
      execute: run("query_artifact_rows"),
    }),
    create_app: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.create_app,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.create_app },
      inputSchema: artifactToolSchemas.create_app,
      execute: run("create_app", madeLine("Made")),
    }),
    list_app_templates: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.list_app_templates,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.list_app_templates },
      inputSchema: artifactToolSchemas.list_app_templates,
      execute: run("list_app_templates"),
    }),
    update_app: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.update_app,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.update_app },
      inputSchema: artifactToolSchemas.update_app,
      execute: run("update_app", madeLine("Updated")),
    }),
    write_app_records: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.write_app_records,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.write_app_records },
      inputSchema: artifactToolSchemas.write_app_records,
      execute: run("write_app_records"),
    }),
    show_ui: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.show_ui,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.show_ui },
      inputSchema: artifactToolSchemas.show_ui,
      execute: run("show_ui", () => "Here's what you can do next."),
    }),
    list_databases: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.list_databases,
      inputSchema: artifactToolSchemas.list_databases,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.list_databases },
      execute: run("list_databases"),
    }),
    read_database_schema: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.read_database_schema,
      inputSchema: artifactToolSchemas.read_database_schema,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.read_database_schema },
      execute: run("read_database_schema"),
    }),
    query_database: aiTool({
      description: ARTIFACT_TOOL_DESCRIPTIONS.query_database,
      inputSchema: artifactToolSchemas.query_database,
      metadata: { activity: ARTIFACT_TOOL_ACTIVITY.query_database },
      execute: run("query_database"),
    }),
  };
};
