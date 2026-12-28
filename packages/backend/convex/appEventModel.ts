import type { Infer } from "convex/values";
import { v } from "convex/values";

// Things that happen in a workspace that event-based routines can start
// from (docs: event routines). The emitter writes one `appEvents` row per
// event (appEvents.emitAppEvent) and nothing else: a subscriber reads the
// rows (by type, newest first) or hooks `emitAppEvent` itself. Types:
//
//   artifact.row_added   someone added an entry to a form (artifacts.addRow):
//                        artifactId, rowId, threadId, and a one-line summary
//                        ("Dana added Bread · USD 4.50 to Daily sales").
//   artifact.step_done   someone ticked off a step of a checklist
//                        (artifacts.setStep): artifactId, threadId, and a line
//                        ("Ticked off Sign up at netlify.com (2 of 3)").

export const APP_EVENT_TYPES = [
  "artifact.row_added",
  "artifact.step_done",
] as const;
export type AppEventType = (typeof APP_EVENT_TYPES)[number];

export const appEventTypeValidator = v.union(
  v.literal("artifact.row_added"),
  v.literal("artifact.step_done")
);

export const appEventFields = {
  organizationId: v.string(),
  type: appEventTypeValidator,
  at: v.number(),
  /** Who caused it: `user:<id>` or an agent key. */
  actor: v.string(),
  threadId: v.optional(v.id("threads")),
  artifactId: v.optional(v.id("artifacts")),
  rowId: v.optional(v.id("artifactRows")),
  /** One line people can read. */
  summary: v.string(),
};
const appEventValidator = v.object(appEventFields);
export type AppEvent = Infer<typeof appEventValidator>;

/** How long events are kept. */
export const APP_EVENT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
