import { z } from "zod";
import { internal } from "../_generated/api";
import {
  FINDING_DETAIL_MAX,
  FINDING_REF_MAX,
  FINDING_TITLE_MAX,
  PROGRESS_TEXT_MAX,
  QUESTION_MAX,
  REPORT_FACT_LABEL_MAX,
  REPORT_FACT_VALUE_MAX,
  REPORT_FACTS_MAX,
  REPORT_FINDINGS_MAX,
  REPORT_SUMMARY_MAX,
} from "../workerReportModel";
import { parseToolInput } from "./define";
import type { AnyHandoffTool, ToolInput } from "./types";

// Worker-only tools (docs/handoff-mcp-design.md section 5): a harness run
// reaches them through the "handoff" MCP server workerMcp.ts adds to every
// run, with a session token (apiTokens.ts) that only works for its own live
// session. They're not workspace changes: no preview, approval or team
// write limit, and they don't appear in the orchestrator's or a member's
// tool list (surface "worker" only). Kept out of HANDOFF_TOOLS (the design
// doc's table); `toolByName` still resolves them.

const reportInput = z.object({
  status: z
    .enum(["done", "blocked", "needs_input"])
    .describe(
      "done = finished the task; blocked = can't finish (say why); needs_input = waiting on an answer."
    ),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(
      REPORT_SUMMARY_MAX,
      `summary must be at most ${REPORT_SUMMARY_MAX} characters: rewrite it as one or two shorter sentences that lead with the result, then call report_result again.`
    )
    .describe(
      `<= ${REPORT_SUMMARY_MAX} chars, plain text, leads with the result (what you found, fixed or concluded), then anything left. Code identifiers in backticks.`
    ),
  facts: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(REPORT_FACT_LABEL_MAX),
        value: z.string().trim().min(1).max(REPORT_FACT_VALUE_MAX),
      })
    )
    .max(REPORT_FACTS_MAX)
    .optional()
    .describe('A few key facts, e.g. {label: "Root cause", value: "..."}.'),
  findings: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(FINDING_TITLE_MAX),
        severity: z.enum(["critical", "high", "medium", "low", "info"]),
        detail: z.string().max(FINDING_DETAIL_MAX).optional(),
        ref: z
          .string()
          .max(FINDING_REF_MAX)
          .optional()
          .describe('File:line, URL or check name, e.g. "src/api.ts:42".'),
      })
    )
    .max(REPORT_FINDINGS_MAX)
    .optional()
    .describe("Concrete findings (reviews, investigations); omit otherwise."),
});

const progressInput = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .max(PROGRESS_TEXT_MAX * 2)
    .describe(
      `What you're doing now, <= ${PROGRESS_TEXT_MAX} chars ("Running the test suite").`
    ),
});

const askInput = z.object({
  question: z
    .string()
    .trim()
    .min(1)
    .max(QUESTION_MAX)
    .describe("One clear question the orchestrator can answer."),
});

const workerTool = <I extends ToolInput>(spec: {
  description: string;
  handler: AnyHandoffTool["handler"];
  input: I;
  name: string;
  title: string;
}): AnyHandoffTool => ({
  name: spec.name,
  area: "worker",
  title: spec.title,
  description: spec.description,
  input: spec.input,
  kind: "write",
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  surfaces: ["worker"],
  capability: "member",
  approval: "none",
  backs: [],
  impl: {},
  handler: spec.handler,
});

export const reportResult: AnyHandoffTool = workerTool({
  name: "report_result",
  title: "Report the turn's result",
  description:
    "Call once at the end of every turn: status, a one-sentence summary that leads with the result, a few facts. Then end your turn.",
  input: reportInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(reportResult, raw) as z.output<
      typeof reportInput
    >;
    return await ctx.runMutation(internal.workerReports.recordReport, {
      actor,
      status: input.status,
      summary: input.summary,
      facts: input.facts ?? [],
      findings: input.findings ?? [],
    });
  },
});

export const postProgress: AnyHandoffTool = workerTool({
  name: "post_progress",
  title: "Show what you're doing",
  description:
    "Update your one-line live status for the team during a long task (at most once every 10 s). Not a summary.",
  input: progressInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(postProgress, raw) as z.output<
      typeof progressInput
    >;
    return await ctx.runMutation(internal.workerReports.postProgress, {
      actor,
      text: input.text,
    });
  },
});

export const askOrchestrator: AnyHandoffTool = workerTool({
  name: "ask_orchestrator",
  title: "Ask the orchestrator",
  description:
    "Ask the orchestrator that gave you this task a question you can't answer from the code. Then end your turn with report_result needs_input.",
  input: askInput,
  handler: async (ctx, actor, raw) => {
    const input = parseToolInput(askOrchestrator, raw) as z.output<
      typeof askInput
    >;
    return await ctx.runMutation(internal.workerReports.askOrchestrator, {
      actor,
      question: input.question,
    });
  },
});

export const WORKER_TOOLS: readonly AnyHandoffTool[] = [
  reportResult,
  postProgress,
  askOrchestrator,
];

export const WORKER_TOOL_NAMES = WORKER_TOOLS.map((tool) => tool.name);
