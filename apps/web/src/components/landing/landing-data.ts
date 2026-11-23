// Static facts the landing copy repeats in several places. The harness list
// is the connectable set (liveHarnessIdValidator in
// packages/backend/convex/harnessProtocol.ts): add one here and every
// mention on the page follows.

export const SHOWN_HARNESSES = [
  { id: "claude-code", name: "Claude Code" },
  { id: "cursor", name: "Cursor" },
  { id: "github-copilot", name: "GitHub Copilot" },
] as const;

/** "Claude Code, Cursor or GitHub Copilot". */
export const harnessList = (conjunction: "and" | "or") => {
  const names = SHOWN_HARNESSES.map((harness) => harness.name);
  const last = names.at(-1) ?? "";
  if (names.length < 2) {
    return last;
  }
  return `${names.slice(0, -1).join(", ")} ${conjunction} ${last}`;
};
