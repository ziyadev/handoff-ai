import { useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { NEW_CHAT_PATH } from "#/lib/quick-chat.ts";
import type { QuickAction } from "#/lib/quick-prompt.ts";

const PaletteCommandRunner = lazy(() =>
  import("#/components/quick-prompt/palette-command-runner.tsx").then(
    (module) => ({ default: module.PaletteCommandRunner })
  )
);

interface QuickActionBridgeProps {
  onNewThread: () => void;
  onOpenShortcuts: () => void;
}

interface PendingCommand {
  id: string;
  /** A new run of the same command remounts the runner. */
  nonce: number;
}

/**
 * Desktop app, main window: runs what the quick prompt (its own window,
 * routes/quick.tsx) picked. apps/desktop/src-tauri/src/quick.rs shows this
 * window and calls `window.__handoffQuickAction`.
 */
export const QuickActionBridge = ({
  onNewThread,
  onOpenShortcuts,
}: QuickActionBridgeProps) => {
  const router = useRouter();
  const [command, setCommand] = useState<PendingCommand>();
  const done = useCallback(() => setCommand(undefined), []);

  useEffect(() => {
    const handle = (action: QuickAction) => {
      if (action.kind === "navigate") {
        router.navigate({ href: action.path });
      } else if (action.kind === "new-chat") {
        router.navigate({ href: NEW_CHAT_PATH });
      } else {
        setCommand({ id: action.id, nonce: Date.now() });
      }
    };
    window.__handoffQuickAction = handle;
    return () => {
      if (window.__handoffQuickAction === handle) {
        window.__handoffQuickAction = undefined;
      }
    };
  }, [router]);

  if (!command) {
    return null;
  }
  return (
    <Suspense>
      <PaletteCommandRunner
        id={command.id}
        key={command.nonce}
        onDone={done}
        onNewThread={onNewThread}
        onOpenShortcuts={onOpenShortcuts}
      />
    </Suspense>
  );
};
