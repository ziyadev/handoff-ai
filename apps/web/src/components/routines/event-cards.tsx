import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { RoutineFileActionRow } from "@handoff/backend/convex/routineModel";
import { FILE_TYPE_LABELS } from "@handoff/backend/convex/routineTriggers";
import { Undo02Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useAction } from "convex/react";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "#/components/ui/card.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { formatDateTimeValue } from "#/lib/format-date.ts";
import { routineWhen, watchLine, watchState } from "#/lib/routine-status.ts";
import type { RoutineRow } from "#/lib/routines.ts";
import { routineErrorMessage } from "#/lib/routines.ts";
import { formatAgoAt, threadParam } from "#/lib/threads.ts";

// The routine page's cards for event routines (docs/plans/routines.md,
// "Event routines"): "When" (what starts it and how watching goes) in
// place of the schedule card, and Activity (each file the agent moved or
// renamed, with Undo).

const CHANGE_WORDS = {
  added: "added",
  changed: "changed",
  deleted: "removed",
} as const;

const Row = ({ label, children }: { children: ReactNode; label: string }) => (
  <>
    <dt className="text-fg-2 pt-px">{label}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </>
);

const toneDot = {
  ok: "bg-green",
  error: "bg-red",
  off: "bg-fg-4",
} as const;

/** "When…": the trigger in plain words, its state and its settings. */
export const TriggerCard = ({
  routine,
  now,
}: {
  now: number;
  routine: RoutineRow;
}) => {
  const state = watchState(routine);
  const { trigger } = routine;
  return (
    <Card data-testid="routine-trigger">
      <CardHeader>
        <CardTitle>When</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm" data-testid="routine-when">
          {routineWhen(routine)}
        </p>
        {routine.whenPreview ? (
          <p className="text-fg-2 text-xs">{routine.whenPreview}</p>
        ) : null}
        <p
          className="text-fg-2 flex items-center gap-2 text-xs"
          data-testid="routine-watch-line"
        >
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              toneDot[state.tone],
              state.tone === "ok" && "animate-pulse"
            )}
          />
          {watchLine(routine, now)}
        </p>
        {state.message ? (
          <p
            className={cn(
              "text-xs",
              state.tone === "error" ? "text-red" : "text-fg-3"
            )}
          >
            {state.message}
          </p>
        ) : null}
        {trigger?.kind === "script" ? (
          <details className="text-xs">
            <summary className="text-fg-2 hover:text-foreground cursor-pointer select-none">
              Details
            </summary>
            <dl className="mt-2 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
              <Row label="Checks">
                Every {trigger.everySeconds} s, on this computer
              </Row>
              <Row label="Internet">{trigger.network ? "Yes" : "No"}</Row>
              <Row label="Pace">
                At most one run every {trigger.cooldownSeconds} s
              </Row>
            </dl>
            <pre className="bg-surface-2 mt-2 max-h-56 overflow-auto rounded-md p-2.5 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap">
              {trigger.code}
            </pre>
          </details>
        ) : null}
        {trigger?.kind === "folder" ? (
          <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
            <Row label="Folder">
              <span className="font-mono text-[12px]">{trigger.path}</span>
            </Row>
            <Row label="Files">
              {trigger.fileTypes === "custom"
                ? `Matching ${trigger.glob ?? ""}`
                : FILE_TYPE_LABELS[trigger.fileTypes]}
              {trigger.subfolders ? ", subfolders too" : ""}
            </Row>
            <Row label="Runs when">
              {trigger.changes.map((change) => CHANGE_WORDS[change]).join(", ")}
            </Row>
            <Row label="Files go to">
              {trigger.destination ? (
                <span className="font-mono text-[12px]">
                  {trigger.destination}
                </span>
              ) : (
                <span className="text-fg-3">Inside the watched folder</span>
              )}
            </Row>
            <Row label="Pace">
              Waits {trigger.settleSeconds}s for a file to settle · at most{" "}
              {trigger.maxPerMinute} a minute
            </Row>
          </dl>
        ) : null}
      </CardContent>
    </Card>
  );
};

const ActivityItem = ({
  action,
  now,
}: {
  action: RoutineFileActionRow;
  now: number;
}) => {
  const undo = useAction(api.routineFiles.undo);
  const [pending, setPending] = useState(false);
  const onUndo = useCallback(async () => {
    setPending(true);
    try {
      const result = await undo({ actionId: action._id });
      if (result.ok) {
        toast.success("Moved back", { description: action.from });
      } else {
        toast.error(result.message);
      }
    } catch (error) {
      toast.error(routineErrorMessage(error, "Couldn't undo it. Try again."));
    } finally {
      setPending(false);
    }
  }, [action._id, action.from, undo]);
  const undone = action.undoneAt !== undefined;
  return (
    <li
      className="border-divider flex items-start gap-3 border-t px-3.5 py-2.5 first:border-t-0"
      data-testid="routine-activity-item"
    >
      <div className="min-w-0 flex-1 text-sm">
        <p className={cn("break-words", undone && "text-fg-3 line-through")}>
          {action.summary}
        </p>
        <p className="text-fg-3 mt-0.5 text-xs tabular-nums">
          {undone ? "Undone · " : ""}
          {formatDateTimeValue(action.createdAt)}
          {action.thread ? (
            <>
              {" · "}
              <Link
                className="decoration-border-strong font-mono text-[12px] underline-offset-3 hover:underline"
                params={{ threadId: threadParam(action.thread.key) }}
                to="/threads/$threadId"
              >
                {action.thread.key}
              </Link>
            </>
          ) : null}
        </p>
      </div>
      {action.canUndo ? (
        <Button
          disabled={pending}
          onClick={onUndo}
          size="sm"
          variant="secondary"
        >
          <Icon icon={Undo02Icon} />
          Undo
        </Button>
      ) : (
        <span className="text-fg-3 shrink-0 pt-px text-xs tabular-nums">
          {formatAgoAt(action.createdAt, now)}
        </span>
      )}
    </li>
  );
};

/** Files the routine's runs moved or renamed, newest first, with Undo. */
export const ActivityCard = ({
  routineId,
  now,
}: {
  now: number;
  routineId: Id<"routines">;
}) => {
  const { data: actions } = useQuery(
    convexQuery(api.routineFiles.activity, { routineId })
  );
  const body = () => {
    if (actions === undefined) {
      return (
        <div className="flex flex-col gap-2 p-3.5">
          <Skeleton className="rounded-pill h-3 w-[min(280px,70%)]" />
          <Skeleton className="rounded-pill h-2.5 w-32" />
        </div>
      );
    }
    if (actions.length === 0) {
      return (
        <p className="text-fg-3 px-4 py-7 text-center text-sm">
          Nothing moved yet. Each file the agent moves or renames shows up here,
          with Undo.
        </p>
      );
    }
    return (
      <ul aria-label="Activity">
        {actions.map((action) => (
          <ActivityItem action={action} key={action._id} now={now} />
        ))}
      </ul>
    );
  };
  return (
    <section
      aria-labelledby="routine-activity"
      className="flex flex-col gap-2.5"
    >
      <h2
        className="text-md font-semibold tracking-[-0.01em]"
        id="routine-activity"
      >
        Activity
      </h2>
      <div className="bg-card overflow-hidden rounded-xl border">{body()}</div>
    </section>
  );
};
