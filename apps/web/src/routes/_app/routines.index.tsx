import { describeSchedule } from "@handoff/backend/convex/routineSchedule";
import { describeTrigger } from "@handoff/backend/convex/routineTriggers";
import { Add01Icon, RepeatIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { PageData } from "#/components/page-data.tsx";
import { RoutineSheet } from "#/components/routines/routine-sheet.tsx";
import {
  RoutinesTable,
  RoutinesTableSkeleton,
} from "#/components/routines/routines-table.tsx";
import type {
  RoutineTemplate,
  RoutineTemplateId,
} from "#/components/routines/templates.ts";
import {
  EVENT_TEMPLATE_IDS,
  ROUTINE_TEMPLATE_IDS,
  routineTemplates,
  shownTemplateIds,
} from "#/components/routines/templates.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { onboardingSavedQuery } from "#/lib/onboarding.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { prefetch } from "#/lib/route-data.ts";
import { toTrigger } from "#/lib/routine-triggers.ts";
import type { RoutineId } from "#/lib/routines.ts";
import { routinesQuery, toSchedule } from "#/lib/routines.ts";
import { flagParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { useNow } from "#/lib/signals.ts";
import { activeWorkspaceQuery, useCan } from "#/lib/workspace.ts";

const PAGE_QUERIES = [routinesQuery, activeWorkspaceQuery];

export const Route = createFileRoute("/_app/routines/")({
  // `?new=true` opens the create sheet (`&template=<id>` prefills it) and
  // `?edit=<routineId>` edits one, so both deep-link and Back closes them.
  validateSearch: searchParams({
    new: flagParam,
    template: textParam,
    edit: textParam,
  }),
  head: () => ({ meta: seo({ title: "Routines" }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: RoutinesPageRoute,
});

const PLACE_NAMES: Record<string, string> = {
  downloads: "Downloads",
  pictures: "Pictures",
  documents: "Documents",
  desktop: "Desktop",
};

/** "Weekdays at 09:00" or "When a PDF is added to Downloads". */
const templateWhen = (template: RoutineTemplate): string => {
  const scheduleLine = describeSchedule(
    toSchedule(template.schedule),
    "local time"
  );
  const { trigger } = template;
  if (!trigger || trigger.kind === "schedule") {
    return scheduleLine;
  }
  const path =
    trigger.folder.path || PLACE_NAMES[trigger.place ?? ""] || "a folder";
  return describeTrigger(
    toTrigger({ ...trigger, folder: { ...trigger.folder, path } }),
    scheduleLine
  );
};

const TemplateCard = ({
  id,
  onPick,
}: {
  id: RoutineTemplateId;
  onPick: (id: RoutineTemplateId) => void;
}) => {
  const pick = useCallback(() => onPick(id), [id, onPick]);
  const template = routineTemplates[id];
  return (
    <button
      className="bg-card hover:border-border-strong flex flex-col gap-1 rounded-xl border p-3.5 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
      onClick={pick}
      type="button"
    >
      <span className="text-base font-medium">{template.name}</span>
      <span className="text-fg-2 text-sm">{template.summary}</span>
      <span className="text-fg-3 mt-1 text-xs">{templateWhen(template)}</span>
    </button>
  );
};

const NoRoutines = ({
  canCreate,
  onTemplate,
  onCreate,
}: {
  canCreate: boolean;
  onCreate: () => void;
  onTemplate: (id: RoutineTemplateId) => void;
}) => {
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const hasCode = (overview?.repositories ?? []).some(
    (repository) => !repository.plainFolder
  );
  const { data: saved } = useQuery(onboardingSavedQuery);
  const works = saved?.work ? [saved.work, ...(saved.moreWork ?? [])] : [];
  const templateIds = shownTemplateIds({ hasCode, works });
  return (
    <EmptyState
      description={
        canCreate
          ? "Run an agent on a schedule, or when something happens: a file lands in a folder, a form gets an entry, a task finishes. Each run opens a thread, so you review the work like any other. Start from a template or from scratch."
          : "Routines run an agent on a schedule or when something happens, and open a thread each time. Ask a workspace admin for permission to start threads to create one."
      }
      icon={RepeatIcon}
      title="No routines yet"
    >
      {canCreate ? (
        <div className="flex w-full max-w-[820px] flex-col items-center gap-3">
          <div className="grid w-full grid-cols-3 gap-3 max-md:grid-cols-1">
            {templateIds.map((id) => (
              <TemplateCard id={id} key={id} onPick={onTemplate} />
            ))}
          </div>
          <Button onClick={onCreate} size="sm" variant="secondary">
            Start from scratch
          </Button>
        </div>
      ) : null}
    </EmptyState>
  );
};

/** Event templates under the list ("When something happens"). */
const EventIdeas = ({
  onPick,
}: {
  onPick: (id: RoutineTemplateId) => void;
}) => (
  <section aria-labelledby="event-ideas" className="mt-8">
    <h2
      className="text-fg-3 mb-2.5 text-[11px] font-semibold tracking-[0.06em] uppercase"
      id="event-ideas"
    >
      When something happens
    </h2>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
      {EVENT_TEMPLATE_IDS.map((id) => (
        <TemplateCard id={id} key={id} onPick={onPick} />
      ))}
    </div>
  </section>
);

function RoutinesPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <RoutinesPage />
    </PageData>
  );
}

function RoutinesPage() {
  const search = Route.useSearch();
  const template = ROUTINE_TEMPLATE_IDS.find((id) => id === search.template);
  const navigate = useNavigate({ from: Route.fullPath });
  const canCreate = useCan("thread:create");
  const { data: routines } = useQuery(routinesQuery);
  const now = useNow();

  const openCreate = useCallback(
    () => navigate({ search: { new: true }, resetScroll: false }),
    [navigate]
  );
  const openTemplate = useCallback(
    (id: RoutineTemplateId) =>
      navigate({ search: { new: true, template: id }, resetScroll: false }),
    [navigate]
  );
  const openEdit = useCallback(
    (edit: RoutineId) => navigate({ search: { edit }, resetScroll: false }),
    [navigate]
  );
  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );

  const editing = search.edit
    ? routines?.find(
        (routine) => routine._id === search.edit && routine.canEdit
      )
    : undefined;
  const creating = search.new === true && canCreate;

  const body = () => {
    if (routines === undefined) {
      return <RoutinesTableSkeleton />;
    }
    if (routines.length === 0) {
      return (
        <NoRoutines
          canCreate={canCreate}
          onCreate={openCreate}
          onTemplate={openTemplate}
        />
      );
    }
    return (
      <>
        <RoutinesTable now={now} onEdit={openEdit} routines={routines} />
        {canCreate ? <EventIdeas onPick={openTemplate} /> : null}
      </>
    );
  };

  return (
    <AppPage
      actions={
        canCreate ? (
          <Button onClick={openCreate}>
            <Icon icon={Add01Icon} />
            New routine
          </Button>
        ) : null
      }
      subtitle="Work that repeats on a schedule or when something happens. Each run opens a thread."
      title="Routines"
    >
      {body()}
      <RoutineSheet
        onClose={closeSheet}
        open={creating || editing !== undefined}
        routine={editing}
        template={creating ? template : undefined}
      />
    </AppPage>
  );
}
