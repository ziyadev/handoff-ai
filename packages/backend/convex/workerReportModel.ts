import type { Infer } from "convex/values";
import { v } from "convex/values";
import { agentSaysValidator } from "./agentSays";

// Structured worker reports (docs/handoff-mcp-design.md section 5). A worker
// calls the handoff MCP `report_result` tool before it ends a turn; the row
// waits here until `sessions.finishTurn` consumes it (one per session: the
// last call of the turn wins). Pure module so schema.ts can import it;
// workerReports.ts holds the functions.

export const REPORT_SUMMARY_MAX = 200;
export const REPORT_FACTS_MAX = 5;
export const REPORT_FACT_LABEL_MAX = 24;
export const REPORT_FACT_VALUE_MAX = 80;
export const REPORT_FINDINGS_MAX = 10;
export const FINDING_TITLE_MAX = 120;
export const FINDING_DETAIL_MAX = 500;
export const FINDING_REF_MAX = 200;
export const PROGRESS_TEXT_MAX = 140;
export const QUESTION_MAX = 500;

export const reportStatusValidator = v.union(
  v.literal("done"),
  v.literal("blocked"),
  v.literal("needs_input")
);
export type ReportStatus = Infer<typeof reportStatusValidator>;

export const findingSeverityValidator = v.union(
  v.literal("critical"),
  v.literal("high"),
  v.literal("medium"),
  v.literal("low"),
  v.literal("info")
);

export const reportFindingValidator = v.object({
  title: v.string(),
  severity: findingSeverityValidator,
  detail: v.optional(v.string()),
  ref: v.optional(v.string()),
});
export type ReportFinding = Infer<typeof reportFindingValidator>;

export const reportFactValidator = v.object({
  label: v.string(),
  value: v.string(),
});

export const workerReportFields = {
  organizationId: v.string(),
  threadId: v.id("threads"),
  sessionId: v.id("sessions"),
  agentKey: v.string(),
  status: reportStatusValidator,
  summary: v.string(),
  facts: v.array(reportFactValidator),
  findings: v.array(reportFindingValidator),
  /** What the worker stated for the person (agentSays.ts). */
  says: v.optional(agentSaysValidator),
  at: v.number(),
};
const workerReportValidator = v.object(workerReportFields);
export type WorkerReport = Infer<typeof workerReportValidator>;
