import { v } from "convex/values";
import { artifactRefValidator } from "./artifactModel";
import { uiBlockValidator } from "./uiBlockModel";

/**
 * Artifacts and UI blocks an agent made this turn that its next message,
 * update or report carries (pendingMessageParts, messageParts.ts).
 */
export const pendingMessagePartFields = {
  threadId: v.id("threads"),
  /** The agent whose next message, update or report carries them. */
  authorKey: v.string(),
  artifacts: v.array(artifactRefValidator),
  blocks: v.array(uiBlockValidator),
  updatedAt: v.number(),
};
