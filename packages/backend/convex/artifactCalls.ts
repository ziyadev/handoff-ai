import type { z } from "zod";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import type { AppDefinition } from "./appModel";
import { APP_NAME_MAX, formApp } from "./appModel";
import { appTemplate, templatesText } from "./appTemplates";
import { ArtifactInputError } from "./artifactModel";
import type { artifactToolSchemas } from "./artifactToolKit";
import { contentFromInput, hasContent, kindOfInput } from "./artifactToolKit";
import { databaseCalls } from "./databases";

// What the artifact and UI-block tools do, for any agent: the orchestrator's
// tools (artifactTools.ts) and the worker MCP tools (handoffTools/worker.ts).

export interface ArtifactActor {
  /** The agent (absent = the thread's lead). */
  authorKey?: string;
  threadId: Id<"threads">;
}

type Schemas = typeof artifactToolSchemas;
export type Input<Name extends keyof Schemas> = z.output<Schemas[Name]>;

const asToolError = (error: unknown): never => {
  if (error instanceof ArtifactInputError) {
    throw new Error(error.message);
  }
  throw error;
};

/**
 * What create_app makes: a form app laid out from its fields, the agent's
 * definition, or a template (renamed). Always a spec app: custom code only
 * ever comes in as a custom component on one of its pages.
 */
export const appOfCreateInput = (
  input: Pick<
    Input<"create_app">,
    "app" | "description" | "form_app" | "template" | "name"
  >
): AppDefinition => {
  const given = [input.form_app, input.app, input.template].filter(
    (each) => each !== undefined
  );
  if (given.length !== 1) {
    throw new Error(
      given.length === 0
        ? "Pass form_app (a form and its records), app (the whole definition) or template (list_app_templates)."
        : "Pass only one of form_app, app and template."
    );
  }
  if (input.form_app) {
    return formApp(input.form_app);
  }
  if (input.app) {
    return input.app;
  }
  if (!input.template) {
    throw new Error("Pass a template (list_app_templates).");
  }
  const found = appTemplate(input.template);
  if (!found) {
    throw new Error(
      `No template "${input.template}". list_app_templates lists them.`
    );
  }
  const name = input.name?.trim().slice(0, APP_NAME_MAX);
  if (!name) {
    return found.app;
  }
  // A renamed template keeps no words of the old business: its description too.
  const description = input.description?.trim();
  if (!description) {
    throw new Error(
      `A template renamed "${name}" needs its description too: one sentence on what it's for here.`
    );
  }
  return { ...found.app, name, description };
};

/** The tools' work, for one agent; `afterPost`: it already posted this turn. */
export const artifactCalls = (
  ctx: ActionCtx,
  actor: ArtifactActor,
  afterPost: () => boolean = () => false
) => ({
  create_artifact: async (input: Input<"create_artifact">) => {
    let content: ReturnType<typeof contentFromInput>;
    try {
      content = contentFromInput(input.kind, input);
    } catch (error) {
      return asToolError(error);
    }
    const result = await ctx.runMutation(internal.artifacts.createForAgent, {
      actor,
      title: input.title,
      content,
      afterPost: afterPost(),
      ...(input.tell_me_on_new_entry
        ? { onRowAdded: "tell_agent" as const }
        : {}),
    });
    return result;
  },
  update_artifact: async (input: Input<"update_artifact">) => {
    const kind = kindOfInput(input);
    let content: ReturnType<typeof contentFromInput> | undefined;
    try {
      content =
        kind && hasContent(input) ? contentFromInput(kind, input) : undefined;
    } catch (error) {
      return asToolError(error);
    }
    let onRowAdded: "tell_agent" | "nothing" | undefined;
    if (input.tell_me_on_new_entry !== undefined) {
      onRowAdded = input.tell_me_on_new_entry ? "tell_agent" : "nothing";
    }
    return await ctx.runMutation(internal.artifacts.updateForAgent, {
      actor,
      artifactId: input.artifact_id,
      afterPost: afterPost(),
      ...(input.title ? { title: input.title } : {}),
      ...(content ? { content } : {}),
      ...(input.change ? { note: input.change } : {}),
      ...(onRowAdded ? { onRowAdded } : {}),
    });
  },
  read_artifact: async (input: Input<"read_artifact">) =>
    await ctx.runQuery(internal.artifacts.readForAgent, {
      actor,
      ...(input.artifact_id ? { artifactId: input.artifact_id } : {}),
      ...(input.version ? { version: input.version } : {}),
    }),
  query_artifact_rows: async (input: Input<"query_artifact_rows">) =>
    await ctx.runQuery(internal.artifacts.queryRowsForAgent, {
      actor,
      artifactId: input.artifact_id,
      ...(input.from ? { from: input.from } : {}),
      ...(input.to ? { to: input.to } : {}),
      ...(input.limit ? { limit: input.limit } : {}),
      ...(input.collection ? { collection: input.collection } : {}),
    }),
  // The definition travels as JSON: its expressions aren't Convex field names.
  create_app: async (input: Input<"create_app">) => {
    const app = appOfCreateInput(input);
    if (app.kind !== "spec") {
      throw new Error(
        "Apps are made with Handoff's components: put custom HTML in a custom component on a page."
      );
    }
    return await ctx.runMutation(internal.artifacts.createForAgent, {
      actor,
      title: app.name,
      content: { kind: "app", definition: JSON.stringify(app) },
      ...(input.records ? { records: JSON.stringify(input.records) } : {}),
      afterPost: afterPost(),
      ...(input.tell_me_on_new_entry
        ? { onRowAdded: "tell_agent" as const }
        : {}),
    });
  },
  list_app_templates: async (_input: Input<"list_app_templates">) =>
    await Promise.resolve(templatesText()),
  update_app: async (input: Input<"update_app">) => {
    let onRowAdded: "tell_agent" | "nothing" | undefined;
    if (input.tell_me_on_new_entry !== undefined) {
      onRowAdded = input.tell_me_on_new_entry ? "tell_agent" : "nothing";
    }
    return await ctx.runMutation(internal.apps.updateAppForAgent, {
      actor,
      artifactId: input.app_id,
      afterPost: afterPost(),
      ...(input.app === undefined
        ? {}
        : { definition: JSON.stringify(input.app) }),
      ...(input.patch ? { patch: JSON.stringify(input.patch) } : {}),
      ...(input.files ? { files: JSON.stringify(input.files) } : {}),
      ...(input.component ? { component: input.component } : {}),
      ...(input.change ? { note: input.change } : {}),
      ...(onRowAdded ? { onRowAdded } : {}),
    });
  },
  write_app_records: async (input: Input<"write_app_records">) =>
    await ctx.runMutation(internal.apps.writeRecordsForAgent, {
      actor,
      artifactId: input.app_id,
      ...(input.collection ? { collection: input.collection } : {}),
      ...(input.add ? { add: input.add } : {}),
      ...(input.update ? { update: input.update } : {}),
      ...(input.remove ? { remove: input.remove } : {}),
    }),
  show_ui: async (input: Input<"show_ui">) =>
    await ctx.runMutation(internal.artifacts.showUiForAgent, {
      actor,
      blocks: input.blocks,
      afterPost: afterPost(),
    }),
  list_databases: async (_input: Input<"list_databases">) =>
    await databaseCalls(ctx, actor.threadId).list_databases(),
  read_database_schema: async (input: Input<"read_database_schema">) =>
    await databaseCalls(ctx, actor.threadId).read_database_schema(input),
  query_database: async (input: Input<"query_database">) =>
    await databaseCalls(ctx, actor.threadId).query_database(input),
});

export type ArtifactToolName = keyof Schemas;
