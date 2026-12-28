import { z } from "zod";
import { ASK_FIRST_ITEM_MAX } from "./askFirst";

// The one approval primitive, as tool schemas: before a gated action an
// agent says, in its own plain words, what it is about to do, what changes
// and whether it can be undone. The orchestrator's and a worker's
// request_approval share these fields; gated calls carry `ask_first`
// (threadPermissions.askFirstCheck). Pure module.

export const ABOUT_TO_MAX = 280;
export const CHANGES_MAX = 400;

/** A gated call's answer to the person's Ask me first list. */
export const askFirstField = z
  .string()
  .trim()
  .max(ASK_FIRST_ITEM_MAX)
  .optional()
  .describe(
    'The person\'s Ask me first line this falls under, or "none" when it falls under none. Left out, it asks.'
  );

export const approvalAskFields = {
  about_to: z
    .string()
    .trim()
    .min(1)
    .max(ABOUT_TO_MAX)
    .describe(
      "One plain sentence that starts \"I'm about to\": what you'll do, in words anyone understands (no tool, file or code names)."
    ),
  changes: z
    .string()
    .trim()
    .max(CHANGES_MAX)
    .optional()
    .describe(
      "What changes for the person afterwards, in one or two plain sentences."
    ),
  can_undo: z
    .boolean()
    .describe("Whether the person can take it back afterwards."),
  ask_first: z
    .string()
    .trim()
    .max(ASK_FIRST_ITEM_MAX)
    .optional()
    .describe("The person's Ask me first line that made you ask, if one did."),
};
