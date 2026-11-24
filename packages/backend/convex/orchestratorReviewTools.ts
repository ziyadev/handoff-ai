import type { ToolSet } from "ai";
import type { ActionCtx } from "./_generated/server";
import type { McpBridgeOptions } from "./orchestratorMcp";

// Orchestrator PR review tools (read and answer review feedback).
// Spread into the non-parked turn toolset (orchestratorAgent.buildTurnTools).
// Stub: filled in by workstream D2.

export const buildReviewTools = (
  _ctx: ActionCtx,
  _bridge: McpBridgeOptions
): ToolSet => ({});
