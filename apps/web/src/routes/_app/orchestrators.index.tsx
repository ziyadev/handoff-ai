import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useCallback } from "react";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import { NewOrchestratorSheet } from "#/components/orchestrator/new-orchestrator-sheet.tsx";
import {
  LeadCard,
  NewOrchestratorCard,
  SpecialistCard,
} from "#/components/orchestrator/orchestrator-cards.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  useAgentRoles,
  useOrchestrators,
} from "#/lib/mock-orchestrator-store.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/orchestrators/")({
  // `?new=true` opens the create sheet (deep-linkable, Back closes it).
  validateSearch: z.object({
    new: z.boolean().optional().catch(undefined),
  }),
  head: () => ({ meta: seo({ title: "Orchestrators" }) }),
  component: OrchestratorsPage,
});

const GroupHeading = ({ title, count }: { count?: number; title: string }) => (
  <h2 className="text-fg-3 text-2xs mb-2.5 flex items-center gap-2 font-semibold tracking-[0.06em] uppercase">
    {title}
    {count === undefined ? null : <span className="tabular-nums">{count}</span>}
  </h2>
);

function OrchestratorsPage() {
  const { new: creating } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const orchestrators = useOrchestrators();
  const roles = useAgentRoles();
  const lead = orchestrators.find((item) => item.isLead);
  const specialists = orchestrators.filter((item) => !item.isLead);

  const openCreate = useCallback(
    () => navigate({ search: { new: true }, resetScroll: false }),
    [navigate]
  );
  const closeCreate = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );

  return (
    <AppPage
      actions={
        <Button onClick={openCreate}>
          <PlusIcon />
          New orchestrator
        </Button>
      }
      subtitle="Handoff leads every thread. Specialists take the work it hands them and report back."
      title="Orchestrators"
    >
      {lead ? (
        <section aria-label="Lead orchestrator" className="mb-7">
          <GroupHeading title="Lead" />
          <LeadCard lead={lead} roles={roles} specialists={specialists} />
        </section>
      ) : null}

      <section aria-label="Specialists">
        <GroupHeading count={specialists.length} title="Specialists" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-3">
          {specialists.map((specialist, index) => (
            <SpecialistCard
              index={index}
              key={specialist.id}
              orchestrator={specialist}
              roles={roles}
            />
          ))}
          <NewOrchestratorCard index={specialists.length} />
        </div>
      </section>

      <NewOrchestratorSheet onClose={closeCreate} open={creating === true} />
    </AppPage>
  );
}
