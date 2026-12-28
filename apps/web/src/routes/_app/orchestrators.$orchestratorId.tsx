import {
  AlertCircleIcon,
  Clock02Icon,
  PauseCircleIcon,
  PlayIcon,
  WorkflowCircle03Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback, useEffect } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { DecisionLog } from "#/components/orchestrator/decision-log.tsx";
import { OrchestratorMemory } from "#/components/orchestrator/page/orchestrator-memory.tsx";
import {
  OrchestratorPageHeader,
  OrchestratorPageHeaderSkeleton,
} from "#/components/orchestrator/page/orchestrator-page-header.tsx";
import type { OrchestratorTab } from "#/components/orchestrator/page/orchestrator-tabs.tsx";
import {
  OrchestratorTabs,
  OrchestratorTabsSkeleton,
} from "#/components/orchestrator/page/orchestrator-tabs.tsx";
import {
  OrchestratorThreads,
  useOpenThreadCount,
} from "#/components/orchestrator/page/orchestrator-threads.tsx";
import { PageData } from "#/components/page-data.tsx";
import { TeamSections } from "#/components/team/profile/team-profile.tsx";
import { TeamSettingsCards } from "#/components/team/profile/team-settings-cards.tsx";
import { OrchestratorActivity } from "#/components/teammates/orchestrator-activity.tsx";
import { useWorkingNow } from "#/components/teammates/teammate-data.ts";
import type { ThreadsViewMode } from "#/components/threads/board/view-preference.ts";
import { useThreadsViewPreference } from "#/components/threads/board/view-preference.ts";
import { ThreadTableSkeleton } from "#/components/threads/table/thread-table-skeleton.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { recentDecisionsQuery } from "#/lib/orchestrator-decisions.ts";
import { orchestratorThreadIdsQuery } from "#/lib/orchestrator-threads.ts";
import { prefetch, usePageTitle } from "#/lib/route-data.ts";
import { choiceParam, searchParams } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { useNow } from "#/lib/signals.ts";
import {
  agentRolesQuery,
  orchestratorBySlugQuery,
  orchestratorsQuery,
  toastTeamError,
  useAgentRoles,
  useCanManageTeam,
  useOrchestratorBySlug,
  useOrchestrators,
  useSetOrchestratorStatus,
} from "#/lib/team.ts";
import type { OrchestratorDetail, OrchestratorId } from "#/lib/team-types.ts";
import { activeWorkspaceQuery } from "#/lib/workspace.ts";

const pageQueries = (slug: string) => [
  orchestratorBySlugQuery(slug),
  orchestratorsQuery,
  agentRolesQuery,
  activeWorkspaceQuery,
];

const searchSchema = searchParams({
  tab: choiceParam([
    "profile",
    "board",
    "list",
    "activity",
    "team",
    "memory",
    "settings",
  ]),
});

// A team's page (its lead is an orchestrator), laid out like a project: a
// header (avatar and name, both editable in place) over view tabs. Profile
// (the default) is what the team owns, its topics, agents and skills; Board
// and List are its tasks; Activity what it is doing and decided; Memory the
// facts and lessons it keeps; Settings short self-saving cards. There is no
// Edit mode: every field saves itself.
export const Route = createFileRoute("/_app/orchestrators/$orchestratorId")({
  // `?tab=` picks the view; without it, Profile. The old `?tab=team` opens
  // Profile (where the agents are now).
  validateSearch: searchSchema,
  loader: ({ context: { queryClient }, params }) => {
    const bySlug = orchestratorBySlugQuery(params.orchestratorId);
    prefetch(queryClient, ...pageQueries(params.orchestratorId));
    // A specialist's Board and List are scoped to the threads it joined.
    queryClient
      .query(bySlug)
      .then((orchestrator) => {
        if (orchestrator && !orchestrator.isLead) {
          prefetch(queryClient, orchestratorThreadIdsQuery(orchestrator._id));
        }
      })
      .catch(() => undefined);
    return {
      name:
        queryClient.getQueryData<{ name: string } | null>(bySlug.queryKey)
          ?.name ?? null,
    };
  },
  head: ({ loaderData }) => ({
    meta: seo({ title: loaderData?.name ?? "Team" }),
  }),
  component: OrchestratorDetailRoute,
});

/** A flush page (no max width): the header, then the tab body. */
const FlushPage = ({ children }: { children: ReactNode }) => (
  <div className="animate-rise-in flex min-h-full flex-col">{children}</div>
);

/** Board and List sit in the gutters they have under `AppPage wide`. */
const THREADS_BODY = "max-nav:px-4 max-nav:pb-24 px-6 pt-3 pb-18";
const ACTIVITY_BODY =
  "max-nav:px-4 max-nav:pb-24 mx-auto w-full max-w-[1240px] px-6 pt-5 pb-18";
const PROFILE_BODY =
  "max-nav:px-4 max-nav:pb-24 mx-auto w-full max-w-[1240px] px-6 pt-6 pb-18";

const DECISION_SKELETON_ROWS = 4;

const DecisionsSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col px-3.5 pb-3">
    {Array.from({ length: DECISION_SKELETON_ROWS }, (_, index) => (
      <div
        className="flex gap-2.5 py-2.5"
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        key={index}
      >
        <Skeleton className="size-[24px] shrink-0 rounded-full" />
        <div className="flex flex-1 flex-col gap-1.5 pt-1">
          <Skeleton className="rounded-pill h-3 w-3/5" />
          <Skeleton className="rounded-pill h-2.5 w-4/5" />
          <Skeleton className="rounded-pill h-2.5 w-1/4" />
        </div>
      </div>
    ))}
  </div>
);

const DecisionsBody = ({
  orchestratorId,
}: {
  orchestratorId: OrchestratorId;
}) => {
  const { data, isError } = useQuery(recentDecisionsQuery(orchestratorId));
  const now = useNow();
  if (isError) {
    return (
      <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
        <Icon
          aria-hidden="true"
          className="text-red size-[24px]"
          icon={AlertCircleIcon}
        />
        <h3 className="text-md font-semibold">Couldn't load decisions</h3>
        <p className="text-fg-2 max-w-[340px] text-sm">
          Something went wrong reading this team's activity. Reload the page to
          try again.
        </p>
      </div>
    );
  }
  if (data === undefined) {
    return <DecisionsSkeleton />;
  }
  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1.5 px-4 py-7 text-center">
        <Icon
          aria-hidden="true"
          className="text-fg-4 size-[24px]"
          icon={Clock02Icon}
        />
        <h3 className="text-md font-semibold">No decisions yet</h3>
        <p className="text-fg-2 max-w-[340px] text-sm">
          Routing, delegations, hand-offs and approvals show up here once this
          team starts working.
        </p>
      </div>
    );
  }
  return (
    <div className="px-3.5 pb-1.5">
      <DecisionLog decisions={data} now={now} />
    </div>
  );
};

const ActivityAside = ({
  orchestratorId,
}: {
  orchestratorId: OrchestratorId;
}) => (
  <section
    aria-labelledby="recent-decisions"
    className="bg-card rounded-xl border"
  >
    <div className="flex items-center gap-2 px-3.5 pt-3 pb-1">
      <h2 className="text-base font-semibold" id="recent-decisions">
        Recent decisions
      </h2>
    </div>
    <DecisionsBody orchestratorId={orchestratorId} />
  </section>
);

const PausedAlert = ({
  orchestrator,
  canManage,
  onResume,
}: {
  canManage: boolean;
  onResume: () => void;
  orchestrator: OrchestratorDetail;
}) => (
  <Alert className="max-nav:mx-4 mx-6 mt-3 w-auto" variant="warn">
    <Icon icon={PauseCircleIcon} />
    <AlertDescription className="text-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="min-w-0 flex-1">
        {orchestrator.name} is paused.{" "}
        {orchestrator.isLead
          ? "New signals are logged but nothing is triaged until you resume it."
          : "Handoff keeps this work on its own team until you resume it."}
      </span>
      {canManage ? (
        <Button onClick={onResume} size="sm" variant="secondary">
          <Icon icon={PlayIcon} />
          Resume
        </Button>
      ) : null}
    </AlertDescription>
  </Alert>
);

/**
 * The tab to show: `?tab=` when it names a view, else Profile. Visiting
 * Board or List also stores it, so /threads opens on the same view.
 */
const useOrchestratorTab = () => {
  const { tab: linked } = Route.useSearch();
  const { email } = useCurrentUser();
  const [stored, setStored] = useThreadsViewPreference(email);
  const linkedView = linked === "board" || linked === "list" ? linked : null;
  useEffect(() => {
    if (linkedView !== null && linkedView !== stored) {
      setStored({ view: linkedView });
    }
  }, [linkedView, setStored, stored]);
  const tab: OrchestratorTab =
    linked === undefined || linked === "team" ? "profile" : linked;
  return tab;
};

/** The team's Profile tab: the same sections as its peek, full width. */
const TeamProfileTab = ({
  canManage,
  team,
}: {
  canManage: boolean;
  team: OrchestratorDetail;
}) => {
  const { roles } = useAgentRoles();
  const { byRole } = useWorkingNow();
  return (
    <div className={PROFILE_BODY}>
      <div className="max-w-[760px]">
        <TeamSections
          byRole={byRole}
          canManage={canManage}
          roles={roles}
          team={team}
        />
      </div>
    </div>
  );
};

/** Pause / Resume from the paused banner. */
const useToggleStatus = (team: OrchestratorDetail) => {
  const setStatus = useSetOrchestratorStatus();
  return useCallback(async () => {
    const status = team.status === "paused" ? "online" : "paused";
    try {
      await setStatus({ id: team._id, status });
    } catch (error) {
      toastTeamError(error, "Couldn't change the status. Try again.");
    }
  }, [setStatus, team._id, team.status]);
};

function OrchestratorTeammate({ saved }: { saved: OrchestratorDetail }) {
  const navigate = useNavigate();
  const canManage = useCanManageTeam();
  const tab = useOrchestratorTab();
  const openCount = useOpenThreadCount(saved);
  const toggleStatus = useToggleStatus(saved);

  const changeView = useCallback(
    (view: ThreadsViewMode) => {
      navigate({
        to: ".",
        search: (prev) => ({ ...prev, tab: view }),
        replace: true,
        resetScroll: false,
      }).catch(() => undefined);
    },
    [navigate]
  );

  const threadsTab = tab === "board" || tab === "list";

  return (
    <FlushPage>
      <OrchestratorPageHeader
        canManage={canManage}
        orchestrator={saved}
        tabs={
          <OrchestratorTabs
            counts={{ board: openCount }}
            slug={saved.slug}
            tab={tab}
          />
        }
      />
      {saved.status === "paused" ? (
        <PausedAlert
          canManage={canManage}
          onResume={toggleStatus}
          orchestrator={saved}
        />
      ) : null}
      {tab === "profile" ? (
        <TeamProfileTab canManage={canManage} team={saved} />
      ) : null}
      {/* One ThreadsView for Board and List (not keyed by tab), so its
          toolbar and filters stay put when the view changes. */}
      {threadsTab ? (
        <div className={THREADS_BODY}>
          <OrchestratorThreads
            onViewChange={changeView}
            orchestrator={saved}
            view={tab}
          />
        </div>
      ) : null}
      {tab === "activity" ? (
        <div className={ACTIVITY_BODY}>
          <OrchestratorActivity
            aside={<ActivityAside orchestratorId={saved._id} />}
            orchestratorId={saved._id}
          />
        </div>
      ) : null}
      {tab === "memory" ? (
        <div className={ACTIVITY_BODY}>
          <OrchestratorMemory canManage={canManage} orchestrator={saved} />
        </div>
      ) : null}
      {tab === "settings" ? (
        <div className={PROFILE_BODY}>
          <TeamSettingsCards canManage={canManage} team={saved} />
        </div>
      ) : null}
    </FlushPage>
  );
}

const DetailSkeleton = () => (
  <FlushPage>
    <OrchestratorPageHeaderSkeleton tabs={<OrchestratorTabsSkeleton />} />
    <div aria-hidden="true" className={THREADS_BODY}>
      <ThreadTableSkeleton />
    </div>
  </FlushPage>
);

function OrchestratorDetailRoute() {
  const { orchestratorId } = Route.useParams();
  return (
    <PageData
      fallback={<DetailSkeleton />}
      queries={pageQueries(orchestratorId)}
    >
      <OrchestratorDetailPage />
    </PageData>
  );
}

function OrchestratorDetailPage() {
  const { orchestratorId } = Route.useParams();
  const { orchestrator } = useOrchestratorBySlug(orchestratorId);
  usePageTitle(orchestrator?.name);
  // Seeds an empty workspace, so /orchestrators/handoff works on day one.
  const { isPending: teamPending } = useOrchestrators();

  if (orchestrator === undefined || (orchestrator === null && teamPending)) {
    return <DetailSkeleton />;
  }

  if (!orchestrator) {
    return (
      <EmptyState
        description="It may have been archived, or the link is from another workspace."
        icon={WorkflowCircle03Icon}
        title="Team not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/teams">See the team</Link>
        </Button>
      </EmptyState>
    );
  }

  return <OrchestratorTeammate key={orchestrator._id} saved={orchestrator} />;
}
