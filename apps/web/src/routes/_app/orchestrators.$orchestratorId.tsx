import {
  AlertCircleIcon,
  Clock02Icon,
  PauseCircleIcon,
  PlayIcon,
  WorkflowCircle03Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { DecisionLog } from "#/components/orchestrator/decision-log.tsx";
import {
  ORCHESTRATOR_SECTION_IDS,
  OrchestratorSheet,
} from "#/components/orchestrator/orchestrator-sheet.tsx";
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
import { OrchestratorTeam } from "#/components/orchestrator/page/orchestrator-team.tsx";
import {
  OrchestratorThreads,
  useOpenThreadCount,
} from "#/components/orchestrator/page/orchestrator-threads.tsx";
import { useOrchestratorDraft } from "#/components/orchestrator/use-orchestrator-draft.ts";
import { PageData } from "#/components/page-data.tsx";
import { OrchestratorActivity } from "#/components/teammates/orchestrator-activity.tsx";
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
  useArchiveOrchestrator,
  useCanManageTeam,
  useOrchestratorBySlug,
  useOrchestrators,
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
  tab: choiceParam(["board", "list", "activity", "team", "memory", "settings"]),
});

// An orchestrator's page, laid out like a project: a header (avatar, badges,
// team, actions) over view tabs, Board and List (the workspace threads view
// scoped to it), Activity (what it is working on and decided), Team (its
// roles) and Memory (the facts, lessons and skills it keeps). "Edit" opens
// every setting in a right-side sheet (orchestrator-sheet.tsx); edits stay
// in a local draft (use-orchestrator-draft.ts) until saved to Convex.
export const Route = createFileRoute("/_app/orchestrators/$orchestratorId")({
  // `?tab=` picks the view; without it, the viewer's last threads view.
  // `?tab=settings` (the old Settings tab) and `#<section>` (e.g. `#autonomy`)
  // open the editor; both are dropped from the URL once it is open.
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
    meta: seo({ title: loaderData?.name ?? "Orchestrator" }),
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
  "max-nav:px-4 max-nav:pb-24 mx-auto w-full max-w-[1160px] px-6 pt-5 pb-18";
const TEAM_BODY = "max-nav:px-4 max-nav:pb-24 px-6 pt-5 pb-18";

const DECISION_SKELETON_ROWS = 4;

const DecisionsSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col px-3.5 pb-3">
    {Array.from({ length: DECISION_SKELETON_ROWS }, (_, index) => (
      <div
        className="flex gap-2.5 py-2.5"
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        key={index}
      >
        <Skeleton className="size-[22px] shrink-0 rounded-full" />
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
          className="text-red size-[22px]"
          icon={AlertCircleIcon}
        />
        <h3 className="text-md font-semibold">Couldn't load decisions</h3>
        <p className="text-fg-2 max-w-[340px] text-sm">
          Something went wrong reading this orchestrator's activity. Reload the
          page to try again.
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
          className="text-fg-4 size-[22px]"
          icon={Clock02Icon}
        />
        <h3 className="text-md font-semibold">No decisions yet</h3>
        <p className="text-fg-2 max-w-[340px] text-sm">
          Routing, delegations, hand-offs and approvals show up here once this
          orchestrator starts working.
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
 * Whether the page opened on a link into the editor: the old `?tab=settings`
 * or a `#<section>` hash. Strips both from the URL once read (other tabs
 * stay).
 */
const useEditorDeepLink = () => {
  const navigate = useNavigate();
  const { tab } = Route.useSearch();
  const hash = useLocation({ select: (location) => location.hash });
  const section = ORCHESTRATOR_SECTION_IDS.has(hash) ? hash : undefined;
  const [initial] = useState(() => ({
    open: tab === "settings" || section !== undefined,
    section,
  }));
  const stale = tab === "settings" || section !== undefined;
  useEffect(() => {
    if (!stale) {
      return;
    }
    navigate({
      to: ".",
      search: (prev) => ({
        ...prev,
        tab: prev.tab === "settings" ? undefined : prev.tab,
      }),
      hash: "",
      replace: true,
      resetScroll: false,
    });
  }, [navigate, stale]);
  return initial;
};

/**
 * The tab to show: `?tab=` when it names a view, else the viewer's last
 * threads view. Visiting Board or List also stores it, so /threads and every
 * orchestrator page open on the same view.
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
    linked === undefined || linked === "settings" ? stored : linked;
  return tab;
};

function OrchestratorTeammate({ saved }: { saved: OrchestratorDetail }) {
  const navigate = useNavigate();
  const canManage = useCanManageTeam();
  const archive = useArchiveOrchestrator();
  const { draft, dirty, saving, set, save, discard, toggleRule, toggleStatus } =
    useOrchestratorDraft(saved);
  const deepLink = useEditorDeepLink();
  const [editing, setEditing] = useState(deepLink.open);
  const [focusSection, setFocusSection] = useState(deepLink.section);
  const tab = useOrchestratorTab();
  const openCount = useOpenThreadCount(saved);

  // Each visit to the editor starts from the latest saved copy; closing
  // without saving drops the edits.
  const openEditor = useCallback(() => {
    discard();
    setFocusSection(undefined);
    setEditing(true);
  }, [discard]);
  const closeEditor = useCallback(() => setEditing(false), []);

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

  const onSave = useCallback(async () => {
    if (await save()) {
      setEditing(false);
      toast.success(`${draft.name.trim()} saved`, {
        description: saved.isLead
          ? "New signals use these settings right away."
          : "The next hand-off uses these settings.",
      });
    }
  }, [draft.name, save, saved.isLead]);

  const onArchive = useCallback(async () => {
    const { _id: id, name } = saved;
    await navigate({ to: "/settings/orchestrators" });
    try {
      await archive({ id });
      toast.success(`Archived ${name}`, {
        description: "Its roles moved to Handoff's team.",
      });
    } catch (error) {
      toastTeamError(error, `Couldn't archive ${name}. Try again.`);
    }
    return true;
  }, [archive, navigate, saved]);

  const threadsTab = tab === "board" || tab === "list";

  return (
    <FlushPage>
      <OrchestratorPageHeader
        canManage={canManage}
        onEdit={openEditor}
        orchestrator={saved}
        tabs={
          <OrchestratorTabs
            counts={{ board: openCount, team: saved.roleCount }}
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
      {tab === "team" ? (
        <div className={TEAM_BODY}>
          <OrchestratorTeam canManage={canManage} orchestrator={saved} />
        </div>
      ) : null}
      {tab === "memory" ? (
        <div className={ACTIVITY_BODY}>
          <OrchestratorMemory canManage={canManage} orchestrator={saved} />
        </div>
      ) : null}
      <OrchestratorSheet
        canManage={canManage}
        dirty={dirty}
        draft={draft}
        focusSection={focusSection}
        onArchive={onArchive}
        onClose={closeEditor}
        onSave={onSave}
        onTogglePause={toggleStatus}
        open={editing}
        orchestrator={saved}
        saving={saving}
        set={set}
        toggleRule={toggleRule}
      />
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
        title="Orchestrator not found"
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/settings/orchestrators">Back to orchestrators</Link>
        </Button>
      </EmptyState>
    );
  }

  return <OrchestratorTeammate key={orchestrator._id} saved={orchestrator} />;
}
