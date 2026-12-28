import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { ArrowRight01Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useMutation } from "convex/react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { FileChangeDiff } from "#/components/brain/file-change-diff.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { FileChange } from "#/lib/agent-files.ts";
import { changeTitle } from "#/lib/agent-files.ts";
import { useNow } from "#/lib/signals.ts";
import { skillErrorMessage } from "#/lib/skills.ts";
import { useCanManageTeam } from "#/lib/team.ts";
import { formatAgoAt } from "#/lib/threads.ts";

// Changes agents (and people) made to an agent's files (AGENT.md, MEMORY.md,
// USER.md, skills): what changed, why, the diff, and Undo. The thread's
// "updated itself" line and the Brain section's Recent changes list both
// render them.

const useUndo = (change: FileChange) => {
  const undo = useMutation(api.agentFiles.undo);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async () => {
    setBusy(true);
    try {
      await undo({ id: change._id });
      toast.success(`Undid “${change.label}”`);
    } catch (error) {
      toast.error(skillErrorMessage(error, "Couldn't undo that change."));
    } finally {
      setBusy(false);
    }
  }, [change._id, change.label, undo]);
  return { busy, run };
};

interface ChangeItemProps {
  change: FileChange;
  /** Who made it and when, under the title (the Brain section). */
  showActor?: boolean;
  /** Name the agent even on its own change (a thread line lists several). */
  withOwner?: boolean;
}

/** One change: title, reason, Undo, and a "Show changes" diff. */
export const ChangeItem = ({
  change,
  showActor = false,
  withOwner = false,
}: ChangeItemProps) => {
  const canManage = useCanManageTeam();
  const now = useNow();
  const { busy, run } = useUndo(change);
  const diffId = useId();
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const meta = [
    showActor
      ? `${change.actorName} · ${formatAgoAt(change._creationTime, now)}`
      : "",
    change.reason,
  ].filter((part) => part.length > 0);
  return (
    <li
      className="border-divider flex flex-col gap-1.5 border-t px-3.5 py-2.5 first:border-t-0"
      data-slot="file-change"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "text-sm font-medium [overflow-wrap:anywhere]",
              change.undone && "text-fg-3 line-through"
            )}
          >
            {changeTitle(change, withOwner)}
          </p>
          {meta.length > 0 ? (
            <p className="text-fg-3 text-xs [overflow-wrap:anywhere]">
              {meta.join(" · ")}
            </p>
          ) : null}
        </div>
        {change.undone ? (
          <span className="text-fg-3 shrink-0 text-xs">Undone</span>
        ) : null}
        {canManage && !change.undone ? (
          <Button
            disabled={busy}
            onClick={run}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Icon icon={Undo02Icon} />
            Undo
          </Button>
        ) : null}
      </div>
      <button
        aria-controls={diffId}
        aria-expanded={open}
        className="text-fg-2 hover:text-foreground inline-flex w-fit items-center gap-1 rounded-sm text-xs outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={toggle}
        type="button"
      >
        <Icon
          className={cn(
            "ease-out-quint size-3 transition-transform duration-200",
            open && "rotate-90"
          )}
          icon={ArrowRight01Icon}
        />
        {open ? "Hide changes" : "Show changes"} in{" "}
        <span className="font-mono">{change.path}</span>
      </button>
      <Collapse id={diffId} open={open}>
        {open ? (
          <FileChangeDiff
            after={change.after}
            before={change.before}
            id={change._id}
            path={change.path}
          />
        ) : null}
      </Collapse>
    </li>
  );
};

export const ChangeList = ({
  changes,
  empty,
  showActor,
  withOwner,
}: {
  changes: readonly FileChange[] | undefined;
  empty: string;
  showActor?: boolean;
  withOwner?: boolean;
}) => {
  if (changes === undefined) {
    return <Skeleton className="h-14 rounded-xl" />;
  }
  if (changes.length === 0) {
    return <p className="text-fg-3 text-sm">{empty}</p>;
  }
  return (
    <ul className="bg-background overflow-hidden rounded-xl border">
      {changes.map((change) => (
        <ChangeItem
          change={change}
          key={change._id}
          showActor={showActor}
          withOwner={withOwner}
        />
      ))}
    </ul>
  );
};

/** The changes behind one "updated itself" thread line. */
export const ActivityChanges = ({
  activityId,
}: {
  activityId: Id<"threadActivities">;
}) => {
  const { data } = useQuery(
    convexQuery(api.agentFiles.forActivity, { activityId })
  );
  return (
    <ChangeList
      changes={data}
      empty="These changes are no longer recorded."
      withOwner={(data ?? []).some((change) => !change.self)}
    />
  );
};

const FEED_LIMIT = 10;

/**
 * "What changed": an agent's recent file changes (its own, its lead's and
 * people's), newest first, each with its diff and Undo. Standalone.
 */
export const ChangesFeed = ({
  limit = FEED_LIMIT,
  orchestratorId,
  roleId,
}: {
  limit?: number;
  orchestratorId?: string;
  roleId?: string;
}) => {
  const target =
    roleId === undefined
      ? { kind: "orchestrator" as const, id: orchestratorId ?? "" }
      : { kind: "role" as const, id: roleId };
  const { data } = useQuery(
    convexQuery(api.agentFiles.recent, { ...target, limit })
  );
  return (
    <ChangeList
      changes={data}
      empty="Nothing yet. When it updates its files, or you do, the change shows up here with Undo."
      showActor
    />
  );
};
