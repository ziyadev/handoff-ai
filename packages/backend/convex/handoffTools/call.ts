import type { ActionCtx } from "../_generated/server";
import { errorCode, errorMessage } from "./actor";
import { applyWrite } from "./define";
import { toolByName } from "./index";
import type { Actor, CallResult } from "./types";

// The one entry point adapters use (orchestrator handoff_call in WP3, the
// /mcp server in WP4). It never throws for a domain error: failures come
// back as `{ ok: false, error, code }` with one actionable sentence.

export interface CallOptions {
  /**
   * The row revision an approval was given for (from its preview). Applying
   * on a row that changed since fails with `conflict`.
   */
  expectedRevision?: number;
  /** `preview`: compute the change only (writes); reads always run. */
  mode: "preview" | "apply";
}

export const callHandoffTool = async (
  ctx: ActionCtx,
  actor: Actor,
  name: string,
  rawInput: unknown,
  options: CallOptions
): Promise<CallResult> => {
  const tool = toolByName(name);
  if (!tool) {
    return {
      ok: false,
      code: "not_found",
      error: `Unknown Handoff tool "${name}".`,
    };
  }
  try {
    // Worker tools (worker.ts) check their own session: no preview/approval.
    if (tool.kind === "read" || tool.area === "worker") {
      return { ok: true, result: await tool.handler(ctx, actor, rawInput) };
    }
    if (options.mode === "preview" && tool.preview) {
      return { ok: true, preview: await tool.preview(ctx, actor, rawInput) };
    }
    return {
      ok: true,
      result: await applyWrite(
        ctx,
        tool,
        actor,
        rawInput,
        options.expectedRevision
      ),
    };
  } catch (error) {
    return {
      ok: false,
      code: errorCode(error),
      error: errorMessage(error),
    };
  }
};
