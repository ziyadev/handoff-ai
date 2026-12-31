import { FAILURE_LIMIT } from "@handoff/backend/convex/routineModel";
import {
  describeSchedule,
  nextRuns,
} from "@handoff/backend/convex/routineSchedule";
import { PERMISSION_MODE_INFO } from "@handoff/backend/convex/threadPermissions";
import { AlertCircleIcon, RepeatIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { RoutineFlowCard } from "#/components/flow/routine-flow.tsx";
import {
  ActivityCard,
  TriggerCard,
} from "#/components/routines/event-cards.tsx";
import { NextRunsList } from "#/components/routines/next-runs.tsx";
import {
  ResumeButton,
  RoutineActions,
  TakeOverButton,
} from "#/components/routines/routine-actions.tsx";
import { RoutineName } from "#/components/routines/routine-name.tsx";
import { RoutineSheet } from "#/components/routines/routine-sheet.tsx";
import { RoutineStatusBadge } from "#/components/routines/routine-status-badge.tsx";
import { RunHistory } from "#/components/routines/run-history.tsx";
import { PriorityIcon, priorityLabel } from "#/components/threads/priority.tsx";
import {
  Alert,
  AlertAction,
  AlertDescription,
} from "#/components/ui/alert.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import {
  formatDateTimeValue,
  formatDateValue,
  useFormatDate,
} from "#/lib/format-date.ts";
import { preload, usePageTitle } from "#/lib/route-data.ts";
import { isEventRoutine, routineWhen } from "#/lib/routine-status.ts";
import type { RoutineId, RoutineRow } from "#/lib/routines.ts";
import {
  formatIn,
  PREVIEW_RUNS,
  pauseReasonText,
  routineQuery,
} from "#/lib/routines.ts";
import { flagParam, searchParams } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { useNow } from "#/lib/signals.ts";
import { useOrchestrators } from "#/lib/team.ts";

// `$routineId` is the routine's Convex id. A malformed id fails the query
// (argument validation), which reads as "not found" like a missing routine.
const routineIdOf = (param: string) => param as RoutineId;

const searchSchema = searchParams({
  edit: flagParam,
});

export const Route = createFileRoute("/_app/routines/$routineId")({
  // `?edit=true` opens the edit sheet (deep-linkable, Back closes it).
  validateSearch: searchSchema,
  loader: async ({ context: { queryClient }, params }) => {
    const query = routineQuery(routineIdOf(params.routineId));
    await preload(queryClient, query);
    return {
      name:
        queryClient.getQueryData<{ name: string } | null>(query.queryKey)
          ?.name ?? null,
    };
  },
  head: ({ loaderData }) => ({
    meta: seo({ title: loaderData?.name ?? "Routine" }),
  }),
  component: RoutineDetailPage,
});

/** DESIGN.md 4.1 `.page`. */
const DetailPage = ({ children }: { children: ReactNode }) => (
  <div className="animate-rise-in max-nav:px-4 max-nav:pt-5 max-nav:pb-24 mx-auto max-w-[1240px] px-6 pt-7 pb-18">
    {children}
  </div>
);

/** One `dt` / `dd` pair of the details list (DESIGN.md 5.16 properties). */
const Property = ({
  label,
  children,
}: {
  children: ReactNode;
  label: string;
}) => (
  <>
    <dt className="text-fg-2 pt-px">{label}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </>
);

const Muted = ({ children }: { children: ReactNode }) => (
  <span className="text-fg-3">{children}</span>
);

const DetailsCard = ({ routine }: { routine: RoutineRow }) => {
  const { orchestrators } = useOrchestrators();
  const leadName = orchestrators.find((item) => item.isLead)?.name ?? "Lead";
  const priority = routine.priority ?? "none";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[124px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-sm">
          <Property label="Owner">
            <span className="flex flex-col items-start gap-1.5">
              <span>
                <span className="font-medium">{routine.ownerName}</span>
                <span className="text-fg-3 block text-xs">
                  Runs on {routine.ownerName}'s Claude connection
                </span>
              </span>
              {routine.canTakeOver ? (
                <TakeOverButton routine={routine} />
              ) : null}
            </span>
          </Property>
          {routine.trigger?.kind === "folder" ? null : (
            <Property label={IS_DESKTOP ? "Folder" : "Repository"}>
              {routine.repoFullName ?? <Muted>Handoff picks</Muted>}
            </Property>
          )}
          <Property label="Handled by">
            {routine.orchestratorName ?? `${leadName} (lead)`}
          </Property>
          <Property label="Priority">
            <span className="flex items-center gap-1.5">
              <PriorityIcon decorative priority={priority} />
              {priority === "none" ? "No priority" : priorityLabel[priority]}
            </span>
          </Property>
          <Property label="Permission mode">
            {routine.permissionMode ? (
              PERMISSION_MODE_INFO[routine.permissionMode].label
            ) : (
              <Muted>Usual setting</Muted>
            )}
          </Property>
          <Property label="Overlap">
            {routine.overlap === "skip"
              ? "Skip while the previous run is open"
              : "Run even if the previous run is open"}
          </Property>
          <Property label="Runs">
            <span className="tabular-nums">{routine.runCount}</span>
            {routine.lastRunAt === undefined ? null : (
              <Muted> · last {formatDateTimeValue(routine.lastRunAt)}</Muted>
            )}
          </Property>
          {routine.consecutiveFailures > 0 ? (
            <Property label="Failures">
              <span className="text-red tabular-nums">
                {routine.consecutiveFailures} of {FAILURE_LIMIT} in a row
              </span>
            </Property>
          ) : null}
          <Property label="Created">
            {formatDateValue(routine.createdAt, { withYear: true })}
          </Property>
        </dl>
      </CardContent>
    </Card>
  );
};

/**
 * The preview list: from the stored `nextRunAt` while active (so it agrees
 * with the "Next run" line after a skipped or forced fire), else from now.
 */
const previewRuns = (routine: RoutineRow, now: number): number[] => {
  const { nextRunAt, schedule, timezone } = routine;
  if (routine.status === "active" && nextRunAt !== undefined) {
    return [
      nextRunAt,
      ...nextRuns(schedule, timezone, nextRunAt, PREVIEW_RUNS - 1),
    ];
  }
  return nextRuns(schedule, timezone, now, PREVIEW_RUNS);
};

const ScheduleCard = ({
  routine,
  now,
}: {
  now: number;
  routine: RoutineRow;
}) => {
  const active = routine.status === "active";
  const upcoming = previewRuns(routine, now);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Schedule</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2.5">
        <p className="text-sm">
          {describeSchedule(routine.schedule, routine.timezone)}
        </p>
        {active && routine.nextRunAt !== undefined ? (
          <p className="text-fg-2 text-xs">
            Next run {formatDateTimeValue(routine.nextRunAt)} (
            {formatIn(routine.nextRunAt, now)})
          </p>
        ) : null}
        {upcoming.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <p className="text-fg-2 text-xs font-medium">
              {active ? "Next runs" : "Would run if resumed"}
            </p>
            <NextRunsList
              className={active ? undefined : "opacity-60"}
              label={active ? "Upcoming runs" : "Runs if resumed"}
              now={now}
              runs={upcoming}
              timezone={routine.timezone}
            />
          </div>
        ) : (
          <p className="text-fg-3 text-xs">
            This schedule has no upcoming runs.
          </p>
        )}
      </CardContent>
    </Card>
  );
};

const PausedBanner = ({ routine }: { routine: RoutineRow }) => {
  if (routine.status === "active") {
    return null;
  }
  if (routine.pauseReason === "awaiting_approval") {
    return (
      <Alert className="mb-4" data-testid="routine-approval" variant="warn">
        <Icon icon={AlertCircleIcon} />
        <AlertDescription>
          An agent suggested this routine. Check what it does and when it runs,
          then turn it on. Nothing runs until you do.
        </AlertDescription>
        {routine.canEdit ? (
          <AlertAction>
            <ResumeButton routine={routine} />
          </AlertAction>
        ) : null}
      </Alert>
    );
  }
  const reason = routine.pauseReason
    ? pauseReasonText[routine.pauseReason]
    : "Paused.";
  const until = isEventRoutine(routine)
    ? "It won't run until it's resumed."
    : "It won't run on schedule until it's resumed.";
  return (
    <Alert
      className="mb-4"
      variant={routine.status === "error" ? "danger" : "warn"}
    >
      <Icon icon={AlertCircleIcon} />
      <AlertDescription>
        {reason} {until}
      </AlertDescription>
      {routine.canEdit ? (
        <AlertAction>
          <ResumeButton routine={routine} />
        </AlertAction>
      ) : null}
    </Alert>
  );
};

const RoutineView = ({
  routine,
  onEdit,
  onDeleted,
}: {
  onDeleted: () => void;
  onEdit: () => void;
  routine: RoutineRow;
}) => {
  useFormatDate();
  const now = useNow();
  return (
    <>
      <div className="mb-5 flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <RoutineName routine={routine} />
            <RoutineStatusBadge
              pauseReason={routine.pauseReason}
              status={routine.status}
            />
          </div>
          <p className="text-fg-2 mt-1 text-base">{routineWhen(routine)}</p>
        </div>
        <div className="ml-auto max-sm:w-full">
          <RoutineActions
            layout="header"
            onDeleted={onDeleted}
            onEdit={onEdit}
            routine={routine}
          />
        </div>
      </div>

      <PausedBanner routine={routine} />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>What happens</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-base leading-[1.6] break-words whitespace-pre-wrap">
                {routine.prompt}
              </p>
            </CardContent>
          </Card>
          <RoutineFlowCard routineId={routine._id} />
          {routine.trigger?.kind === "folder" ? (
            <ActivityCard now={now} routineId={routine._id} />
          ) : null}
          <RunHistory now={now} routineId={routine._id} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {(routine.trigger?.kind ?? "schedule") === "schedule" ? (
            <ScheduleCard now={now} routine={routine} />
          ) : (
            <TriggerCard now={now} routine={routine} />
          )}
          <DetailsCard routine={routine} />
        </div>
      </div>
    </>
  );
};

const DetailSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col gap-5">
    <div className="flex flex-col gap-2">
      <Skeleton className="rounded-pill h-6 w-[min(320px,60%)]" />
      <Skeleton className="rounded-pill h-3.5 w-56" />
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Skeleton className="h-40 rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  </div>
);

const NotFound = () => (
  <EmptyState
    description="It may have been deleted, or the link is from another workspace."
    icon={RepeatIcon}
    title="Routine not found"
  >
    <Button asChild size="sm" variant="secondary">
      <Link to="/routines">Back to routines</Link>
    </Button>
  </EmptyState>
);

function RoutineDetailPage() {
  const { routineId } = Route.useParams();
  const { edit } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: routine, isError } = useQuery(
    routineQuery(routineIdOf(routineId))
  );
  usePageTitle(routine?.name);

  const openEdit = useCallback(
    () => navigate({ search: { edit: true }, resetScroll: false }),
    [navigate]
  );
  const closeEdit = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );
  const onDeleted = useCallback(
    () => navigate({ to: "/routines" }),
    [navigate]
  );

  const body = () => {
    if (isError || routine === null) {
      return <NotFound />;
    }
    if (routine === undefined) {
      return <DetailSkeleton />;
    }
    return (
      <>
        <RoutineView
          onDeleted={onDeleted}
          onEdit={openEdit}
          routine={routine}
        />
        {routine.canEdit ? (
          <RoutineSheet
            onClose={closeEdit}
            open={edit === true}
            routine={routine}
          />
        ) : null}
      </>
    );
  };

  return <DetailPage>{body()}</DetailPage>;
}
