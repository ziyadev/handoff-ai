import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { Undo02Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { LINE } from "#/components/thread/quiet-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { skillErrorMessage } from "#/lib/skills.ts";
import { useCanManageTeam } from "#/lib/team.ts";
import type { EventActivity } from "#/lib/thread-types.ts";

// "Remembered: The gym closes at 10pm" in a thread (agentMemories.ts): one
// small line per memory change an agent made, with Undo right on it.

export const MemoryLine = ({
  event,
  icon,
  name,
}: {
  event: EventActivity;
  icon: AppIcon;
  name: string;
}) => {
  const canManage = useCanManageTeam();
  const activityId = event.id as Id<"threadActivities">;
  const { data: changes } = useQuery(
    convexQuery(api.agentFiles.forActivity, { activityId })
  );
  const undo = useMutation(api.agentFiles.undo);
  const [busy, setBusy] = useState(false);
  const live = (changes ?? []).filter((change) => !change.undone);
  const run = useCallback(async () => {
    setBusy(true);
    try {
      // Newest first: each undo needs the newer ones undone already.
      for (const change of [...live].reverse()) {
        // biome-ignore lint/performance/noAwaitInLoops: undone in order.
        await undo({ id: change._id });
      }
    } catch (error) {
      toast.error(skillErrorMessage(error, "Couldn't undo that."));
    } finally {
      setBusy(false);
    }
  }, [live, undo]);
  return (
    <div className={LINE} data-slot="memory-line">
      <span className="grid w-6 shrink-0 place-items-center">
        <Icon aria-hidden="true" className="text-fg-4 size-3.5" icon={icon} />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="text-fg-2 font-medium">{name}</span> {event.text}
      </span>
      <time className="text-fg-3 shrink-0 text-xs tabular-nums">
        {event.at}
      </time>
      {canManage && live.length > 0 ? (
        <Button
          className="-my-1 shrink-0"
          disabled={busy}
          onClick={run}
          size="xs"
          type="button"
          variant="ghost"
        >
          <Icon icon={Undo02Icon} />
          Undo
        </Button>
      ) : null}
    </div>
  );
};
