import { Add01Icon } from "@hugeicons/core-free-icons";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import {
  LeadCard,
  NewOrchestratorCard,
  OrchestratorCardsSkeleton,
  SpecialistCard,
} from "#/components/orchestrator/orchestrator-cards.tsx";
import { NewOrchestratorSheet } from "#/components/orchestrator/orchestrator-sheet.tsx";
import { PageData } from "#/components/page-data.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { prefetch } from "#/lib/route-data.ts";
import { flagParam, searchParams } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import {
  agentRolesQuery,
  orchestratorsQuery,
  useAgentRoles,
  useCanManageTeam,
  useOrchestrators,
} from "#/lib/team.ts";
import { activeWorkspaceQuery } from "#/lib/workspace.ts";

const PAGE_QUERIES = [
  orchestratorsQuery,
  agentRolesQuery,
  activeWorkspaceQuery,
];

export const Route = createFileRoute("/_app/settings/orchestrators")({
  // `?new=true` opens the create sheet (deep-linkable, Back closes it).
  validateSearch: searchParams({
    new: flagParam,
  }),
  head: () => ({ meta: seo({ title: "Orchestrators" }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: OrchestratorsPageRoute,
});

const GroupHeading = ({ title, count }: { count?: number; title: string }) => (
  <h2 className="text-fg-3 text-2xs mb-2.5 flex items-center gap-2 font-semibold tracking-[0.06em] uppercase">
    {title}
    {count === undefined ? null : <span className="tabular-nums">{count}</span>}
  </h2>
);

function OrchestratorsPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <OrchestratorsPage />
    </PageData>
  );
}

function OrchestratorsPage() {
  const { new: creating } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const canManage = useCanManageTeam();
  const { orchestrators, isPending } = useOrchestrators();
  const { roles } = useAgentRoles();
  const { byOrchestrator } = useWorkingNow();
  // The list comes back in position order with the lead first.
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
    <SettingsPage
      actions={
        canManage ? (
          <Button onClick={openCreate}>
            <Icon icon={Add01Icon} />
            New orchestrator
          </Button>
        ) : null
      }
      description="Handoff leads every thread. Specialists take the work it hands them and report back."
      title="Orchestrators"
      wide
    >
      {isPending ? (
        <OrchestratorCardsSkeleton />
      ) : (
        <>
          {lead ? (
            <section aria-label="Lead orchestrator" className="mb-7">
              <GroupHeading title="Lead" />
              <LeadCard
                lead={lead}
                roles={roles}
                specialists={specialists}
                working={byOrchestrator.get(lead._id)}
              />
            </section>
          ) : null}

          <section aria-label="Specialists">
            <GroupHeading count={specialists.length} title="Specialists" />
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-3">
              {specialists.map((specialist, index) => (
                <SpecialistCard
                  index={index}
                  key={specialist._id}
                  orchestrator={specialist}
                  roles={roles}
                  working={byOrchestrator.get(specialist._id)}
                />
              ))}
              {canManage ? (
                <NewOrchestratorCard index={specialists.length} />
              ) : null}
            </div>
            {specialists.length === 0 && !canManage ? (
              <p className="text-fg-3 text-sm">
                No specialists yet. Handoff does all the work itself.
              </p>
            ) : null}
          </section>
        </>
      )}

      {canManage ? (
        <NewOrchestratorSheet onClose={closeCreate} open={creating === true} />
      ) : null}
    </SettingsPage>
  );
}
