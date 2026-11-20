import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  EyeOffIcon,
  LayersIcon,
  MessageSquarePlusIcon,
  RadioTowerIcon,
  SearchXIcon,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import type {
  DecisionFilter,
  SeverityFilter,
} from "#/components/signals/signal-filters.tsx";
import { SignalFilters } from "#/components/signals/signal-filters.tsx";
import { SIGNAL_GRID, SignalRow } from "#/components/signals/signal-row.tsx";
import { SignalSheet } from "#/components/signals/signal-sheet.tsx";
import type { Stat } from "#/components/signals/stat-strip.tsx";
import { StatStrip } from "#/components/signals/stat-strip.tsx";
import { Button } from "#/components/ui/button.tsx";
import type {
  MockSignal,
  SignalSource,
  TriageDecision,
} from "#/lib/mock-signals.ts";
import { mockSignals, sourceLabel } from "#/lib/mock-signals.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/signals")({
  // `?signal=<id>` opens the detail sheet, so it deep-links and Back closes it.
  validateSearch: z.object({ signal: z.string().optional() }),
  head: () => ({ meta: seo({ title: "Signals" }) }),
  component: SignalsPage,
});

/** MOCK: the next thread key the orchestrator would allocate. */
const FIRST_NEW_THREAD = 93;

const isIgnored = (signal: MockSignal) =>
  signal.decision.kind === "ignored" ||
  signal.decision.kind === "below-threshold";

const buildStats = (signals: MockSignal[]): Stat[] => {
  const count = (kind: TriageDecision["kind"]) =>
    signals.filter((signal) => signal.decision.kind === kind).length;
  const pending = count("pending");
  const grouped = signals.reduce((sum, signal) => sum + signal.grouped, 0);
  return [
    {
      icon: RadioTowerIcon,
      label: "Signals today",
      value: signals.length,
      hint: pending > 0 ? `${pending} waiting for triage` : "All triaged",
      hintTone: pending > 0 ? "amber" : "green",
    },
    {
      icon: MessageSquarePlusIcon,
      label: "Threads opened",
      value: count("opened"),
      hint: `${count("attached")} attached to existing`,
    },
    {
      icon: EyeOffIcon,
      label: "Ignored",
      value: signals.filter(isIgnored).length,
      hint: `${count("below-threshold")} below threshold`,
    },
    {
      icon: LayersIcon,
      label: "Alerts grouped",
      value: grouped,
      hint: `into ${signals.length} signals`,
    },
  ];
};

const useTriage = () => {
  const [overrides, setOverrides] = useState<Record<string, TriageDecision>>(
    {}
  );
  const [nextKey, setNextKey] = useState(FIRST_NEW_THREAD);

  const signals = useMemo(
    () =>
      mockSignals.map((signal) => {
        const decision = overrides[signal.id];
        return decision ? { ...signal, decision } : signal;
      }),
    [overrides]
  );

  const decide = useCallback(
    (id: string, decision: TriageDecision) =>
      setOverrides((current) => ({ ...current, [id]: decision })),
    []
  );

  const openThread = useCallback(
    (id: string) => {
      const signal = mockSignals.find((item) => item.id === id);
      if (!signal) {
        return;
      }
      const key = `HND-${nextKey}`;
      setNextKey((value) => value + 1);
      decide(id, {
        kind: "opened",
        thread: { id: key.toLowerCase(), key, title: signal.title },
      });
      toast.success(`Opened ${key}. Handoff is planning the work.`);
    },
    [decide, nextKey]
  );

  const ignore = useCallback(
    (id: string) => {
      decide(id, { kind: "ignored", note: "by you" });
      toast("Signal ignored. New events won't reopen it.");
    },
    [decide]
  );

  const mute = useCallback(
    (id: string) => {
      const signal = mockSignals.find((item) => item.id === id);
      decide(id, { kind: "ignored", note: "muted for 7 days" });
      toast(
        `Muted similar ${signal ? sourceLabel[signal.source] : ""} signals for 7 days.`
      );
    },
    [decide]
  );

  return { signals, openThread, ignore, mute };
};

/** Pending triage floats to the top; everything else keeps feed order. */
const byUrgency = (a: MockSignal, b: MockSignal) =>
  Number(b.decision.kind === "pending") - Number(a.decision.kind === "pending");

function SignalsPage() {
  const { signal: selectedId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { signals, openThread, ignore, mute } = useTriage();
  const [sources, setSources] = useState<SignalSource[]>([]);
  const [decision, setDecision] = useState<DecisionFilter>("all");
  const [severity, setSeverity] = useState<SeverityFilter>("all");

  const openSignal = useCallback(
    (id: string) => navigate({ search: { signal: id }, resetScroll: false }),
    [navigate]
  );
  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );
  const clearFilters = useCallback(() => {
    setSources([]);
    setDecision("all");
    setSeverity("all");
  }, []);

  const visible = useMemo(
    () =>
      signals
        .filter(
          (signal) =>
            (sources.length === 0 || sources.includes(signal.source)) &&
            (decision === "all" || signal.decision.kind === decision) &&
            (severity === "all" || signal.severity === severity)
        )
        .sort(byUrgency),
    [signals, sources, decision, severity]
  );
  const stats = useMemo(() => buildStats(signals), [signals]);

  return (
    <AppPage
      subtitle="Alerts and events from your integrations, and what Handoff did with each."
      title="Signals"
    >
      <StatStrip label="Today" stats={stats} />

      <SignalFilters
        decision={decision}
        onDecision={setDecision}
        onSeverity={setSeverity}
        onSources={setSources}
        severity={severity}
        sources={sources}
      />

      {visible.length === 0 ? (
        <EmptyState
          description="No signals match these filters."
          icon={SearchXIcon}
          title="Nothing here"
        >
          <Button onClick={clearFilters} size="sm" variant="secondary">
            Clear filters
          </Button>
        </EmptyState>
      ) : (
        <div className="@container overflow-hidden rounded-xl border">
          <div
            aria-hidden="true"
            className={`text-fg-3 flex min-h-8 items-center border-b px-3.5 text-xs font-medium @max-3xl:hidden ${SIGNAL_GRID}`}
          >
            <span className="pl-[38px]">Signal</span>
            <span>Events</span>
            <span>Last seen</span>
            <span>Triage</span>
          </div>
          <ul aria-label="Signals">
            {visible.map((signal) => (
              <SignalRow
                key={signal.id}
                onOpen={openSignal}
                selected={signal.id === selectedId}
                signal={signal}
              />
            ))}
          </ul>
        </div>
      )}

      <SignalSheet
        onClose={closeSheet}
        onIgnore={ignore}
        onMute={mute}
        onOpenThread={openThread}
        signalId={selectedId}
        signals={signals}
      />
    </AppPage>
  );
}
