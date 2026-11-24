import { describeSchedule } from "@handoff/backend/convex/routineSchedule";
import { Add01Icon, RepeatIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { RoutineSheet } from "#/components/routines/routine-sheet.tsx";
import {
  RoutinesTable,
  RoutinesTableSkeleton,
} from "#/components/routines/routines-table.tsx";
import type { RoutineTemplateId } from "#/components/routines/templates.ts";
import {
  ROUTINE_TEMPLATE_IDS,
  routineTemplates,
} from "#/components/routines/templates.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { RoutineId } from "#/lib/routines.ts";
import { routinesQuery, toSchedule } from "#/lib/routines.ts";
import { seo } from "#/lib/seo.ts";
import { useNow } from "#/lib/signals.ts";
import { activeWorkspaceQuery, useCan } from "#/lib/workspace.ts";

export const Route = createFileRoute("/_app/routines/")({
  // `?new=true` opens the create sheet (`&template=<id>` prefills it) and
  // `?edit=<routineId>` edits one, so both deep-link and Back closes them.
  validateSearch: z.object({
    new: z.boolean().optional().catch(undefined),
    template: z.enum(ROUTINE_TEMPLATE_IDS).optional().catch(undefined),
    edit: z.string().optional().catch(undefined),
  }),
  head: () => ({ meta: seo({ title: "Routines" }) }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(routinesQuery),
      context.queryClient.ensureQueryData(activeWorkspaceQuery),
    ]),
  component: RoutinesPage,
});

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
      <span className="text-fg-3 mt-1 text-xs">
        {describeSchedule(toSchedule(template.schedule), "local time")}
      </span>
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
}) => (
  <EmptyState
    description={
      canCreate
        ? "Run an agent on a schedule. Each run opens a thread, so you review the work like any other. Start from a template or from scratch."
        : "Routines run an agent on a schedule and open a thread each time. Ask a workspace admin for permission to start threads to create one."
    }
    icon={RepeatIcon}
    title="No routines yet"
  >
    {canCreate ? (
      <div className="flex w-full max-w-[760px] flex-col items-center gap-3">
        <div className="grid w-full grid-cols-3 gap-3 max-md:grid-cols-1">
          {ROUTINE_TEMPLATE_IDS.map((id) => (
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

function RoutinesPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const canCreate = useCan("thread:create");
  const { data: routines } = useQuery(routinesQuery);
  const now = useNow();

  const openCreate = useCallback(
    () => navigate({ search: { new: true }, resetScroll: false }),
    [navigate]
  );
  const openTemplate = useCallback(
    (template: RoutineTemplateId) =>
      navigate({ search: { new: true, template }, resetScroll: false }),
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
    return <RoutinesTable now={now} onEdit={openEdit} routines={routines} />;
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
      subtitle="Scheduled agent runs. Each run opens a thread on its owner's Claude connection."
      title="Routines"
    >
      {body()}
      <RoutineSheet
        onClose={closeSheet}
        open={creating || editing !== undefined}
        routine={editing}
        template={creating ? search.template : undefined}
      />
    </AppPage>
  );
}
