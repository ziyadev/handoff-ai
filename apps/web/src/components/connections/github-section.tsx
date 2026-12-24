import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { Add01Icon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  ConnectionRow,
  ConnectionRows,
  ConnectionSection,
} from "#/components/connections/connection-list.tsx";
import { AddRepositoriesDialog } from "#/components/repositories/add-repositories-dialog.tsx";
import { GithubAccounts } from "#/components/repositories/github-accounts.tsx";
import {
  RepoTile,
  SetupStatusBadge,
} from "#/components/repositories/repo-parts.tsx";
import { RepoSheet } from "#/components/repositories/repo-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { RepositoriesOverview } from "#/lib/repositories.ts";
import {
  formatAgo,
  useRefreshRepositories,
  useStartGithubInstall,
} from "#/lib/repositories.ts";

const llmModeQuery = convexQuery(api.llmGateway.mode, {});

const installErrors: Record<string, string> = {
  cancelled: "GitHub setup was cancelled. Nothing was connected.",
  expired: "The GitHub link expired. Connect GitHub again.",
  denied:
    "GitHub didn't grant access. An organization owner may need to approve the Handoff app.",
};
const INSTALL_FAILED = "Couldn't finish connecting GitHub. Try again.";

export interface GithubReturn {
  reason?: string;
  result: "connected" | "error";
}

const announceReturn = ({ reason, result }: GithubReturn) => {
  if (result === "connected") {
    toast.success("GitHub connected");
  } else if (reason === "requested") {
    toast.info(
      "Install requested. An owner of that GitHub organization needs to approve it."
    );
  } else {
    toast.error(
      (reason === undefined ? undefined : installErrors[reason]) ??
        INSTALL_FAILED
    );
  }
};

const Note = ({ children }: { children: string }) => (
  <p className="text-fg-2 rounded-xl border border-dashed px-3.5 py-3 text-sm">
    {children}
  </p>
);

const emptyText = (
  overview: RepositoriesOverview | null,
  desktop: boolean
): string => {
  if (overview === null) {
    return "Pick or create a workspace first.";
  }
  if (!overview.configured && desktop && overview.canManage) {
    return "Handoff creates a private GitHub App on your account in your browser. Install it on the repositories agents may work on, then come back here.";
  }
  if (!overview.configured) {
    return overview.canManage
      ? "This deployment has no GitHub App yet. Run `bun run setup:github-app`, or follow the README."
      : "This deployment has no GitHub App yet. Ask whoever runs Handoff to set it up.";
  }
  if (!overview.canManage) {
    return "Nothing connected yet. Ask an admin to connect it.";
  }
  return overview.installations.length === 0
    ? "Not connected yet. You choose which repositories Handoff can see."
    : "GitHub is connected. Add the repositories agents should work on.";
};

interface GithubSectionProps {
  /** `?add=true`: open the repository picker. */
  add: boolean;
  /** Back from GitHub's install screen. */
  githubReturn: GithubReturn | undefined;
  onClose: () => void;
  /** Drops `add` and the GitHub result from the URL once handled. */
  onHandled: () => void;
  overview: RepositoriesOverview | null;
  /** `?repo=<id>`: the open repository. */
  repoId: string | undefined;
}

export const GithubSection = ({
  add,
  githubReturn,
  onClose,
  onHandled,
  overview,
  repoId,
}: GithubSectionProps) => {
  useRefreshRepositories(repoId);
  const { pending, start } = useStartGithubInstall();
  const [addOpen, setAddOpen] = useState(false);
  const openAdd = useCallback(() => setAddOpen(true), []);
  const announced = useRef(false);
  const repositories = overview?.repositories ?? [];
  const installations = overview?.installations ?? [];
  const canManage = overview?.canManage ?? false;
  const { data: mode } = useQuery(llmModeQuery);
  // The desktop app sets its GitHub App up itself, from the same button.
  const desktop = mode?.desktop === true;
  const canInstall = canManage && (overview?.configured === true || desktop);
  const canAdd = canInstall && installations.length > 0;
  const selected = repositories.find((repo) => repo._id === repoId);

  const result = githubReturn?.result;
  const reason = githubReturn?.reason;
  useEffect(() => {
    if (!(result || add)) {
      return;
    }
    if (result && !announced.current) {
      announced.current = true;
      announceReturn({ reason, result });
    }
    if (result === "connected" || add) {
      setAddOpen(true);
    }
    onHandled();
  }, [add, onHandled, reason, result]);

  // A `?repo=` that isn't in this workspace (removed, or a stale link).
  const stale = repoId !== undefined && overview !== null && !selected;
  useEffect(() => {
    if (stale) {
      onClose();
    }
  }, [onClose, stale]);

  let action: ReactNode = null;
  if (canAdd) {
    action = (
      <Button
        onClick={openAdd}
        size="sm"
        variant={repositories.length > 0 ? "secondary" : "default"}
      >
        <Icon icon={Add01Icon} />
        Add repositories
      </Button>
    );
  } else if (canInstall) {
    action = (
      <Button disabled={pending} onClick={start} size="sm">
        <IntegrationIcon name="github" size={14} />
        Connect GitHub
      </Button>
    );
  }

  return (
    <ConnectionSection
      action={action}
      description="Where agents read code and open pull requests."
      id="github"
      title="GitHub & repositories"
    >
      {repositories.length > 0 ? (
        <ConnectionRows label="Repositories">
          {repositories.map((repo) => (
            <ConnectionRow
              icon={<RepoTile size={32} />}
              key={repo._id}
              meta={
                repo.pushedAt
                  ? `Last push ${formatAgo(repo.pushedAt)}`
                  : "No pushes seen yet"
              }
              search={{ repo: repo._id }}
              status={<SetupStatusBadge setup={repo.setup} />}
              title={repo.fullName}
            />
          ))}
        </ConnectionRows>
      ) : (
        <Note>{emptyText(overview, desktop)}</Note>
      )}
      {installations.length > 0 ? (
        <Collapsible className="mt-2">
          <CollapsibleTrigger className="group text-fg-3 hover:text-foreground flex items-center gap-1.5 rounded-md px-1 py-1 text-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
            GitHub accounts ({installations.length})
            <Icon
              className="size-3 transition-transform group-data-[state=open]:rotate-180"
              icon={ArrowDown01Icon}
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <GithubAccounts
              canManage={canManage}
              connecting={pending}
              installations={installations}
              onConnect={start}
            />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
      <RepoSheet
        canManage={canManage}
        onClose={onClose}
        repo={selected}
        runtimeConfigured={overview?.runtimeConfigured ?? false}
      />
      {canAdd ? (
        <AddRepositoriesDialog
          connecting={pending}
          onConnectAnother={start}
          onOpenChange={setAddOpen}
          open={addOpen}
        />
      ) : null}
    </ConnectionSection>
  );
};
