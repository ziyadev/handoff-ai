import { useCallback, useEffect, useRef, useState } from "react";
import { AppPage } from "#/components/app-page.tsx";
import { GettingStartedCard } from "#/components/home/getting-started-card.tsx";
import type {
  ComposerHandle,
  ComposerPreset,
} from "#/components/home/handoff-composer.tsx";
import { HandoffComposer } from "#/components/home/handoff-composer.tsx";
import { HarnessAlert } from "#/components/home/harness-alert.tsx";
import { LiveThreadsCard } from "#/components/home/live-threads-card.tsx";
import { MoreActivity } from "#/components/home/more-activity.tsx";
import { NeedsYouCard } from "#/components/home/needs-you-card.tsx";
import { useLiveThreads, useNeedsYou } from "#/lib/home-cards.ts";
import { useSetupStatus } from "#/lib/setup.ts";

interface HomeViewProps {
  /** `?compose=1`: focus the composer, with an optional preselection. */
  compose: boolean;
  /** Drops the search params once they are used. */
  onComposed: () => void;
  orchestrator?: string;
  role?: string;
}

/**
 * New task: hand some work off to the agents (a task thread), answer what
 * waits for you, see what's running. Home itself is the chat with Handoff.
 */
export const HomeView = ({
  compose,
  onComposed,
  orchestrator,
  role,
}: HomeViewProps) => {
  const [preset, setPreset] = useState<ComposerPreset>();
  const composerRef = useRef<ComposerHandle | null>(null);
  const focusComposer = useCallback(() => composerRef.current?.focus(), []);

  // "New thread" lands here with ?compose=1: focus, then drop the params so a
  // second `C` (or a reload) behaves the same. A teammate's "Hand off work"
  // adds `orchestrator` / `role`, which the composer preselects.
  useEffect(() => {
    if (compose) {
      if (orchestrator || role) {
        setPreset({ orchestrator, role });
      }
      composerRef.current?.focus();
      onComposed();
    }
  }, [compose, onComposed, orchestrator, role]);

  const setup = useSetupStatus();
  const needsYou = useNeedsYou();
  const threads = useLiveThreads();
  const settingUp = setup !== undefined && !setup.ready;
  const hasNeeds = needsYou.isError || needsYou.items.length > 0;
  // A new workspace sees the two steps and nothing else to read.
  const showThreads = !settingUp || threads.total > 0;

  return (
    <AppPage
      subtitle="Describe the work. Handoff plans it and hands it to your agents."
      title="New task"
    >
      <div className="relative z-10">
        <HarnessAlert needsReconnect={setup?.harness.needsReconnect ?? []} />
        <HandoffComposer handle={composerRef} preset={preset} />
      </div>
      <div className="mt-4 flex min-w-0 flex-col gap-4">
        {settingUp ? <GettingStartedCard setup={setup} /> : null}
        {hasNeeds ? (
          <NeedsYouCard
            isError={needsYou.isError}
            isPending={needsYou.isPending}
            items={needsYou.items}
          />
        ) : null}
        {showThreads ? (
          <LiveThreadsCard
            isError={threads.isError}
            isPending={threads.isPending}
            onCompose={focusComposer}
            threads={threads.items}
          />
        ) : null}
        {setup?.ready ? <MoreActivity /> : null}
      </div>
    </AppPage>
  );
};
