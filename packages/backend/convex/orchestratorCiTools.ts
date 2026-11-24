import type { ToolSet } from "ai";
import type { ActionCtx } from "./_generated/server";
import type { McpBridgeOptions } from "./orchestratorMcp";

// Orchestrator CI inspection tools (failed check details, logs, re-runs).
// Spread into the non-parked turn toolset (orchestratorAgent.buildTurnTools).
// Stub: filled in by workstream D1b.

export const buildCiTools = (
  _ctx: ActionCtx,
  _bridge: McpBridgeOptions
): ToolSet => ({});
