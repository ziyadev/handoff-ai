/**
 * Desktop app: the lead's tools for the person's own files, inside the
 * folders they added to Handoff (orchestratorFolders.ts add_folder):
 * write_file, edit_file and delete_file here, move_file in routineFiles.ts
 * (it also serves folder routines' runs). Each change goes through the
 * desktop host (apps/desktop/host file-actions.ts), which keeps what Undo
 * needs before it changes anything, and lands on the Activity timeline
 * with that way back (actingTool.ts). The thread's permission mode and
 * the person's Ask me first lines gate every change (routineFiles.moveGate,
 * approval purpose `file_move`: one yes, one change).
 */
import type { ToolSet } from "ai";
import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalQuery } from "./_generated/server";
import type { ActingOutcome } from "./actingTool";
import { actingTool } from "./actingTool";
import { fileSummary } from "./activityModel";
import { askFirstField } from "./approvalAsk";
import { isLocalRepository } from "./githubModel";
import { isDesktop } from "./harnessFallback";
import type { FileActionInput, FileActionReply } from "./harnessWorker";
import { fileActionRequest } from "./harnessWorker";
import type { McpBridgeOptions } from "./orchestratorMcp";
import { toolErrorMessage } from "./orchestratorTools";
import { workspaceRepositories } from "./threadCore";

/** The folders the person added to Handoff (git or not). */
export const fileRoots = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.array(v.string()),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      return [];
    }
    return (await workspaceRepositories(ctx, thread.organizationId))
      .filter((row) => isLocalRepository(row) && row.localPath !== undefined)
      .map((row) => row.localPath ?? "");
  },
});

const NO_FOLDERS =
  "No folders are added to Handoff yet: add the person's folder with add_folder first (find_folder finds it by name).";

type ToolReply = Record<string, unknown>;

const refusedWith = (error: string): ActingOutcome<ToolReply> => ({
  changed: false,
  result: { ok: false, error },
});

export interface FileChange {
  /** Asks a person whatever the call says (deleting). */
  alwaysAsks?: boolean;
  /** Gate wording: "Editing this file". */
  gateWhat: string;
  input: FileActionInput;
}

/**
 * One gated change through the host, with its timeline entry. Used by the
 * tools here and by move_file outside a folder routine's run.
 */
export const runFileChange = async (
  ctx: ActionCtx,
  options: McpBridgeOptions,
  change: FileChange,
  askFirst: string | undefined
): Promise<ActingOutcome<ToolReply>> => {
  const { input } = change;
  if (input.roots.length === 0) {
    return refusedWith(NO_FOLDERS);
  }
  try {
    const gate = await ctx.runQuery(internal.routineFiles.moveGate, {
      threadId: options.threadId,
      what: change.gateWhat,
      ...(change.alwaysAsks ? { alwaysAsks: true } : {}),
      ...(askFirst ? { askFirst } : {}),
    });
    if (!gate.ok) {
      return refusedWith(gate.message);
    }
    const reply: FileActionReply = await fileActionRequest(input);
    if (!reply.ok) {
      return refusedWith(reply.message);
    }
    if (gate.approvalId) {
      await ctx.runMutation(internal.threadOps.consumeApproval, {
        activityId: gate.approvalId,
      });
    }
    const summary = fileSummary(input.op, reply.path, reply.to, reply.created);
    await ctx.runMutation(internal.threadOps.addEvent, {
      threadId: options.threadId,
      kind: "status",
      text: summary,
      actorKey: options.agentKey,
    });
    options.turn.actions.push(`${summary}.`);
    return {
      changed: true,
      result: {
        ok: true,
        done: summary,
        path: reply.to ?? reply.path,
        undo: reply.undo
          ? "The person can undo it from Activity."
          : (reply.noUndo ?? "It can't be undone."),
      },
      activity: {
        kind: "file",
        summary,
        detail: reply.to ? `${reply.path} → ${reply.to}` : reply.path,
        inverse: reply.undo
          ? { kind: "file", undo: reply.undo, roots: input.roots }
          : { kind: "none", reason: reply.noUndo ?? "It can't be undone." },
      },
    };
  } catch (error) {
    return refusedWith(toolErrorMessage(error));
  }
};

const pathField = z
  .string()
  .min(1)
  .describe(
    'The file\'s full path, inside a folder the person added, e.g. "/Users/me/Shop/prices.txt".'
  );

export const WRITE_FILE_DESCRIPTION =
  "Create a text file on the person's computer, or replace one's whole content, inside a folder they added to Handoff. The old content is kept so they can undo it from Activity. To change part of a file, use edit_file.";
export const EDIT_FILE_DESCRIPTION =
  "Change one passage of a text file on the person's computer (inside a folder they added): `find` must be in the file exactly once, copied exactly. The old version is kept so they can undo it from Activity.";
export const DELETE_FILE_DESCRIPTION =
  "Delete a file on the person's computer (inside a folder they added). It always asks the person first (request_approval with purpose file_move, then call again once they said yes). A copy is kept so they can undo it from Activity.";

/** Characters the lead writes into a file in one call (the desktop allows 5 MB). */
export const FILE_TEXT_MAX = 200_000;

const writeFileSchema = z.object({
  path: pathField,
  content: z
    .string()
    .max(FILE_TEXT_MAX)
    .describe("The whole new content (text)."),
  ask_first: askFirstField,
});
const editFileSchema = z.object({
  path: pathField,
  find: z
    .string()
    .min(1)
    .max(FILE_TEXT_MAX)
    .describe("The exact passage to change (once in the file)."),
  replace: z.string().max(FILE_TEXT_MAX).describe("What it becomes."),
  ask_first: askFirstField,
});
const deleteFileSchema = z.object({
  path: pathField,
  ask_first: askFirstField,
});

/** The lead's write_file, edit_file and delete_file (desktop app only). */
export const buildLocalFileTools = (
  ctx: ActionCtx,
  options: McpBridgeOptions
): ToolSet => {
  if (options.agentKey || !isDesktop()) {
    return {};
  }
  const acting = { threadId: options.threadId };
  const roots = async (): Promise<string[]> =>
    await ctx.runQuery(internal.localFileTools.fileRoots, {
      threadId: options.threadId,
    });
  const start = (name: string, label: string) => {
    options.turn.toolCalls.push(name);
    options.report(label);
  };
  return {
    write_file: actingTool(ctx, acting, {
      name: "write_file",
      description: WRITE_FILE_DESCRIPTION,
      inputSchema: writeFileSchema,
      run: async (input) => {
        start("write_file", "Writing a file");
        return await runFileChange(
          ctx,
          options,
          {
            gateWhat: "Writing this file",
            input: {
              op: "write",
              path: input.path.trim(),
              content: input.content,
              roots: await roots(),
            },
          },
          input.ask_first
        );
      },
    }),
    edit_file: actingTool(ctx, acting, {
      name: "edit_file",
      description: EDIT_FILE_DESCRIPTION,
      inputSchema: editFileSchema,
      run: async (input) => {
        start("edit_file", "Editing a file");
        return await runFileChange(
          ctx,
          options,
          {
            gateWhat: "Editing this file",
            input: {
              op: "edit",
              path: input.path.trim(),
              find: input.find,
              replace: input.replace,
              roots: await roots(),
            },
          },
          input.ask_first
        );
      },
    }),
    delete_file: actingTool(ctx, acting, {
      name: "delete_file",
      description: DELETE_FILE_DESCRIPTION,
      inputSchema: deleteFileSchema,
      run: async (input) => {
        start("delete_file", "Deleting a file");
        return await runFileChange(
          ctx,
          options,
          {
            gateWhat: "Deleting this file",
            alwaysAsks: true,
            input: {
              op: "delete",
              path: input.path.trim(),
              roots: await roots(),
            },
          },
          input.ask_first
        );
      },
    }),
  };
};
