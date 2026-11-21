import type { LucideIcon } from "lucide-react";
import {
  ExternalLinkIcon,
  FileDiffIcon,
  FolderTreeIcon,
  GitBranchIcon,
  MonitorIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { WorkspaceTab } from "#/components/workspace/types.ts";
import type { SessionSummary } from "#/lib/sessions.ts";

// The workspace tabs have no backend data yet (sessions stream a transcript,
// not a diff, tree, shell or dev server), so each one says so instead of
// showing sample content. The branch and PR stay one click away.

const copy: Record<
  WorkspaceTab,
  { description: string; icon: LucideIcon; title: string }
> = {
  changes: {
    icon: FileDiffIcon,
    title: "Diff view coming soon",
    description:
      "Handoff doesn't show the sandbox's file changes yet. The agent pushes its work to the branch after every turn, so review it on GitHub for now.",
  },
  files: {
    icon: FolderTreeIcon,
    title: "File browser coming soon",
    description:
      "Browsing the sandbox's files isn't available yet. Files the agent reads and edits show up in the conversation.",
  },
  terminal: {
    icon: SquareTerminalIcon,
    title: "Terminal coming soon",
    description:
      "A shell into the sandbox isn't available yet. Commands the agent runs and their output are in the conversation.",
  },
  preview: {
    icon: MonitorIcon,
    title: "Preview coming soon",
    description:
      "Previewing the sandbox's dev server isn't available yet. Pull the branch to try the change locally.",
  },
};

export const WorkspacePlaceholder = ({
  session,
  tab,
}: {
  session: SessionSummary;
  tab: WorkspaceTab;
}) => {
  const { description, icon, title } = copy[tab];
  return (
    <EmptyState description={description} icon={icon} title={title}>
      <div className="flex flex-col items-center gap-2.5">
        {session.branch ? (
          <span className="text-fg-2 flex items-center gap-1.5 text-xs">
            <GitBranchIcon aria-hidden="true" className="text-fg-3 size-3" />
            <span className="sr-only">Branch </span>
            <span className="font-mono text-[11px]">{session.branch}</span>
          </span>
        ) : (
          <span className="text-fg-3 text-xs">
            No branch yet: it appears after the agent's first turn.
          </span>
        )}
        {session.pr ? (
          <Button asChild size="sm" variant="secondary">
            <a href={session.pr.url} rel="noopener noreferrer" target="_blank">
              <ExternalLinkIcon />
              Open pull request #{session.pr.number}
            </a>
          </Button>
        ) : null}
      </div>
    </EmptyState>
  );
};
