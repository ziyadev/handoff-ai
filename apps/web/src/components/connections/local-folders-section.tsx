import { Add01Icon } from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useState } from "react";
import {
  ConnectionRow,
  ConnectionRows,
  ConnectionSection,
} from "#/components/connections/connection-list.tsx";
import { AddFolderDialog } from "#/components/repositories/add-folder-dialog.tsx";
import {
  RepoTile,
  SetupStatusBadge,
} from "#/components/repositories/repo-parts.tsx";
import { RepoSheet } from "#/components/repositories/repo-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { repositoryLabel } from "#/lib/repo-label.ts";
import type { RepositoriesOverview } from "#/lib/repositories.ts";

const Note = ({ children }: { children: string }) => (
  <p className="text-fg-2 rounded-xl border border-dashed px-3.5 py-3 text-sm">
    {children}
  </p>
);

const emptyText = (overview: RepositoriesOverview | null): string => {
  if (overview === null) {
    return "Pick or create a workspace first.";
  }
  return overview.canManage
    ? "No folders yet. Add a folder your agents should work in: documents, a project, anything on this computer."
    : "No folders yet. Ask an admin to add one.";
};

interface LocalFoldersSectionProps {
  /** `?add=true`: open the add dialog. */
  add: boolean;
  onClose: () => void;
  /** Drops `add` from the URL once handled. */
  onHandled: () => void;
  overview: RepositoriesOverview | null;
  /** `?repo=<id>`: the open repository. */
  repoId: string | undefined;
}

/**
 * Settings > Connections in the desktop app: the project folders on this
 * computer agents work on (GitHub is not used there).
 */
export const LocalFoldersSection = ({
  add,
  onClose,
  onHandled,
  overview,
  repoId,
}: LocalFoldersSectionProps) => {
  const [addOpen, setAddOpen] = useState(false);
  const openAdd = useCallback(() => setAddOpen(true), []);
  const repositories = overview?.repositories ?? [];
  const canManage = overview?.canManage ?? false;
  const selected = repositories.find((repo) => repo._id === repoId);

  useEffect(() => {
    if (!add) {
      return;
    }
    if (canManage) {
      setAddOpen(true);
    }
    onHandled();
  }, [add, canManage, onHandled]);

  // A `?repo=` that isn't in this workspace (removed, or a stale link).
  const stale = repoId !== undefined && overview !== null && !selected;
  useEffect(() => {
    if (stale) {
      onClose();
    }
  }, [onClose, stale]);

  return (
    <ConnectionSection
      action={
        canManage ? (
          <Button
            onClick={openAdd}
            size="sm"
            variant={repositories.length > 0 ? "secondary" : "default"}
          >
            <Icon icon={Add01Icon} />
            Add a folder
          </Button>
        ) : null
      }
      description="Agents can read and change files here. In a git folder they work on a copy and bring their changes back as a branch."
      id="github"
      title="Folders on this computer"
    >
      {repositories.length > 0 ? (
        <ConnectionRows label="Folders">
          {repositories.map((repo) => (
            <ConnectionRow
              icon={<RepoTile local={repo.kind === "local"} size={32} />}
              key={repo._id}
              meta={repo.localPath ?? repo.fullName}
              search={{ repo: repo._id }}
              status={<SetupStatusBadge setup={repo.setup} />}
              title={repositoryLabel(repo)}
            />
          ))}
        </ConnectionRows>
      ) : (
        <Note>{emptyText(overview)}</Note>
      )}
      <RepoSheet
        canManage={canManage}
        onClose={onClose}
        repo={selected}
        runtimeConfigured={overview?.runtimeConfigured ?? false}
      />
      {canManage ? (
        <AddFolderDialog onOpenChange={setAddOpen} open={addOpen} />
      ) : null}
    </ConnectionSection>
  );
};
