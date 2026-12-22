import { LiveSessionsCard } from "#/components/home/live-sessions-card.tsx";
import { PulseCard } from "#/components/home/pulse-card.tsx";
import { SignalsCard } from "#/components/home/signals-card.tsx";
import { useLiveSessions, useSignalsToday } from "#/lib/home-cards.ts";

/** Behind "More activity": its code and queries load when it opens. */
export const ActivityCards = () => {
  const sessions = useLiveSessions();
  const signals = useSignalsToday();
  return (
    <div className="flex min-w-0 flex-col gap-4 pt-3">
      <LiveSessionsCard
        isError={sessions.isError}
        isPending={sessions.isPending}
        running={sessions.running}
        sessions={sessions.items}
        spend={sessions.spend}
      />
      <SignalsCard
        isError={signals.isError}
        isPending={signals.isPending}
        signals={signals.items}
      />
      <PulseCard />
    </div>
  );
};
