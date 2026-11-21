/**
 * Before the single-token model, a Claude login lived in a per-user
 * container home that was archived (encrypted) into R2 (`CLAUDE_HOMES`,
 * `claude-home/v1/<org>/<user>.json`). Nothing reads those archives any
 * more; this only deletes them: on Claude disconnect, when a Claude token
 * is stored, and through the one-off `harnessCleanup.switchToTokens` in
 * Convex. Remove the bucket binding once every deployment ran that switch.
 */
import type { Env } from "./env.ts";
import type { Owner } from "./types.ts";

/** R2 key of a user's old Claude home archive. */
export const legacyHomeKey = ({ organizationId, userId }: Owner): string =>
  `claude-home/v1/${encodeURIComponent(organizationId)}/${encodeURIComponent(userId)}.json`;

export const deleteLegacyClaudeHome = async (
  env: Pick<Env, "CLAUDE_HOMES">,
  owner: Owner
): Promise<void> => {
  await env.CLAUDE_HOMES.delete(legacyHomeKey(owner));
};
