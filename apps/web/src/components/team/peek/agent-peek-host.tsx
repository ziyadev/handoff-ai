import { useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { parsePeek } from "#/lib/peek.ts";

// The agent peek (lib/peek.ts), mounted once in the app shell: `?peek=` on
// any page opens an agent's or a team's profile in a right-hand panel over
// it. The panel's code loads the first time one opens.

const PeekSheet = lazy(() =>
  import("#/components/team/peek/agent-peek-sheet.tsx").then((module) => ({
    default: module.AgentPeekSheet,
  }))
);

export const AgentPeekHost = () => {
  const raw = useSearch({
    strict: false,
    select: (search: Record<string, unknown>) => search.peek,
  });
  const target = useMemo(() => parsePeek(raw), [raw]);
  // Stays mounted once opened, so closing can animate out.
  const [opened, setOpened] = useState(false);
  if (target && !opened) {
    setOpened(true);
  }
  if (!opened) {
    return null;
  }
  return (
    <Suspense>
      <PeekSheet target={target} />
    </Suspense>
  );
};
