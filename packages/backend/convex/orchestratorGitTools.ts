import type { ToolSet } from "ai";
import type { ActionCtx } from "./_generated/server";
import type { McpBridgeOptions } from "./orchestratorMcp";

// Orchestrator Git workflow tools (branches, bases, shared branches).
// Spread into the non-parked turn toolset (orchestratorAgent.buildTurnTools).
// Stub: filled in by workstream C2.

export const buildGitTools = (
  _ctx: ActionCtx,
  _bridge: McpBridgeOptions
): ToolSet => ({});
