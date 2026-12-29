import { createFileRoute } from "@tanstack/react-router";
import {
  SettingsPage,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import {
  AgentUsageTable,
  LimitAlerts,
  LoginMeters,
} from "#/components/usage/usage-meter.tsx";
import { seo } from "#/lib/seo.ts";
import { useUsageOverview } from "#/lib/usage.ts";

export const Route = createFileRoute("/_app/settings/usage")({
  head: () => ({ meta: seo({ title: "Usage" }) }),
  component: UsagePage,
});

function UsagePage() {
  const { overview, now } = useUsageOverview();
  const orchestratorLogins =
    overview?.logins.filter((limit) => limit.kind === "orchestrator") ?? [];
  return (
    <SettingsPage
      description="How much each agent used today and this week, and how close each login is to its plan's limits. Limits show only where the provider reports them."
      title="Usage"
    >
      {overview ? (
        <LimitAlerts className="mb-6" logins={overview.logins} now={now} />
      ) : null}
      <SettingsSection
        description="What the provider reported on its latest answer."
        title="Plan limits"
      >
        <div className="flex flex-col gap-4 py-3.5" data-usage-logins="">
          {overview === null ? <Skeleton className="rounded-pill h-3" /> : null}
          {overview && orchestratorLogins.length === 0 ? (
            <p className="text-fg-3 text-sm">
              No login has reported its limits yet. They show after an agent's
              next answer.
            </p>
          ) : null}
          {orchestratorLogins.map((limit) => (
            <section
              aria-label={`${limit.label} limits`}
              className="flex flex-col gap-2"
              key={limit.login}
            >
              <h3 className="text-base font-medium">{limit.label}</h3>
              <LoginMeters limit={limit} now={now} />
            </section>
          ))}
        </div>
      </SettingsSection>
      <SettingsSection
        description="Tokens and runs per agent. The week is today and the six days before it."
        title="By agent"
      >
        <div className="pb-1.5">
          {overview ? (
            <AgentUsageTable agents={overview.agents} />
          ) : (
            <Skeleton className="rounded-pill my-3.5 h-3" />
          )}
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
