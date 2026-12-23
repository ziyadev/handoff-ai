import { useEffect, useMemo, useState } from "react";
import type { MarkSource, StoredMark } from "#/lib/agent-marks.ts";
import { resolveMark } from "#/lib/agent-marks.ts";

/** Long enough that a mark doesn't change with every key typed. */
const SETTLE_MS = 350;

/** The mark an agent being edited wears; follows its name once typing stops. */
export const useDraftMark = ({ icon, mark, name }: MarkSource): StoredMark => {
  const [settledName, setSettledName] = useState(name);
  useEffect(() => {
    const timer = setTimeout(() => setSettledName(name), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [name]);
  return useMemo(
    () => resolveMark({ icon, mark, name: settledName }),
    [icon, mark, settledName]
  );
};
