import { useEffect, useRef } from "react";
import { usePaletteGroups } from "#/components/command-palette.tsx";

/** How long a command waits for its entry (data still loading) before giving up. */
const GIVE_UP_MS = 5000;

interface PaletteCommandRunnerProps {
  id: string;
  onDone: () => void;
  onNewThread: () => void;
  onOpenShortcuts: () => void;
}

/**
 * Runs the palette entry `id` once it exists (the quick prompt picked it in
 * its own window), then reports done. Mounted only while a command waits.
 */
export const PaletteCommandRunner = ({
  id,
  onDone,
  onNewThread,
  onOpenShortcuts,
}: PaletteCommandRunnerProps) => {
  const groups = usePaletteGroups({ onNewThread, onOpenShortcuts, text: "" });
  const ran = useRef<boolean>(false);

  useEffect(() => {
    if (ran.current) {
      return;
    }
    const item = groups
      .flatMap((group) => group.items)
      .find((entry) => entry.id === id);
    if (item) {
      ran.current = true;
      item.run();
      onDone();
    }
  }, [groups, id, onDone]);

  useEffect(() => {
    const timer = window.setTimeout(onDone, GIVE_UP_MS);
    return () => window.clearTimeout(timer);
  }, [onDone]);

  return null;
};
