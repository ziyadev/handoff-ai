import type { ToolSet } from "ai";
import type { ActionCtx } from "./_generated/server";
import type { McpBridgeOptions } from "./orchestratorMcp";

// Orchestrator Inspection tools (diffs, files, session state).
// Spread into the non-parked turn toolset (orchestratorAgent.buildTurnTools).
// Stub: filled in by workstream F1.

export const buildInspectTools = (
  _ctx: ActionCtx,
  _bridge: McpBridgeOptions
): ToolSet => ({});
