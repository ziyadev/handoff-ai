import type { ParticipantColor } from "#/lib/thread-types.ts";

const HUMAN_COLORS: readonly ParticipantColor[] = [
  "indigo",
  "teal",
  "violet",
  "rose",
  "amber",
  "green",
  "blue",
  "orange",
];

const HASH_BASE = 31;
const HASH_MOD = 2_147_483_647;

/** A small stable hash for picking looks from an id. Not for security. */
export const stableHash = (text: string): number => {
  let hash = 0;
  for (const char of text) {
    hash = (hash * HASH_BASE + (char.codePointAt(0) ?? 0)) % HASH_MOD;
  }
  return hash;
};

/** A stable entity colour for a person id. */
export const colorFor = (id: string): ParticipantColor =>
  HUMAN_COLORS[stableHash(id) % HUMAN_COLORS.length] ?? "indigo";
