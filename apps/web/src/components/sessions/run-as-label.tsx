import { Key01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Icon } from "#/components/ui/icon.tsx";
import type { RunAs } from "#/lib/sessions.ts";
import { runAsText } from "#/lib/sessions.ts";
import { membersQuery } from "#/lib/workspace.ts";

interface RunAsLabelProps {
  className?: string;
  /** Hide the key glyph (a dense row that already has its own icons). */
  plain?: boolean;
  runAs: RunAs | undefined;
}

/**
 * "Runs on Sara's Claude" / "Runs on the workspace key": whose account paid
 * for a session (docs/plans/team-launch.md 1.5). Renders nothing for a run
 * that predates the field.
 */
export const RunAsLabel = ({ className, plain, runAs }: RunAsLabelProps) => {
  const { data: members } = useQuery(membersQuery);
  if (!runAs) {
    return null;
  }
  const viewerUserId = members?.members.find(
    (member) => member.isViewer
  )?.userId;
  return (
    <span
      className={cn(
        "text-fg-3 inline-flex min-w-0 items-center gap-1 text-xs",
        className
      )}
    >
      {!plain && runAs.kind === "workspace" ? (
        <Icon aria-hidden="true" className="size-3 shrink-0" icon={Key01Icon} />
      ) : null}
      <span className="truncate">{runAsText(runAs, viewerUserId)}</span>
    </span>
  );
};
