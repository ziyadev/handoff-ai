import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import {
  Add01Icon,
  FolderGitIcon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { AddRepositoriesDialog } from "#/components/repositories/add-repositories-dialog.tsx";
import {
  GithubAccounts,
  GithubAccountsSkeleton,
  SectionEyebrow,
} from "#/components/repositories/github-accounts.tsx";
import {
  RepoCard,
  RepoCardSkeleton,
} from "#/components/repositories/repo-card.tsx";
import { RepoSheet } from "#/components/repositories/repo-sheet.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { RepositoriesOverview } from "#/lib/repositories.ts";
import {
  repositoriesOverviewQuery,
  useRefreshRepositories,
  useStartGithubInstall,
} from "#/lib/repositories.ts";
import { seo } from "#/lib/seo.ts";
import { agentRolesQuery } from "#/lib/team.ts";

export const Route = createFileRoute("/_app/settings/repositories")({
  // `?repo=<id>` opens the repository sheet (deep-linkable). GitHub's install
  // flow comes back with `?github=connected` or `?github=error&reason=…`.
  // `?add=true` opens "Add repositories" (the top bar's + New menu).
  validateSearch: z.object({
    repo: z.string().optional(),
    add: z.boolean().optional().catch(undefined),
    github: z.enum(["connected", "error"]).optional().catch(undefined),
    reason: z.string().optional(),
  }),
  head: () => ({ meta: seo({ title: "Repositories" }) }),
  // The role list labels "Allowed roles" in the sheet and the card counts.
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(repositoriesOverviewQuery),
      context.queryClient.ensureQueryData(agentRolesQuery),
    ]),
  component: RepositoriesPage,
});

const SUBTITLE =
  "GitHub repositories agents can check out, test and open pull requests against.";
const SKELETON_CARDS = ["a", "b", "c"] as const;
const GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3";

type InstallErrorReason = "cancelled" | "expired" | "denied" | "failed";

const installErrors: Record<InstallErrorReason, string> = {
  cancelled: "GitHub setup was cancelled. Nothing was connected.",
  expired: "The GitHub install link expired. Connect GitHub again.",
  denied:
    "GitHub didn't grant access. An organization owner may need to approve the Handoff app.",
  failed: "Couldn't finish connecting GitHub. Try again.",
};
const isInstallErrorReason = (
  value: string | undefined
): value is InstallErrorReason =>
  value !== undefined && Object.hasOwn(installErrors, value);

const PageSkeleton = () => (
  <>
    <Skeleton className="rounded-pill mb-2.5 h-3 w-24" />
    <div className={GRID}>
      {SKELETON_CARDS.map((card) => (
        <RepoCardSkeleton key={card} />
      ))}
    </div>
    <GithubAccountsSkeleton />
  </>
);

/** The desktop app's host serves the GitHub App manifest flow. */
const DESKTOP_GITHUB_SETUP_URL = "http://127.0.0.1:14337/desktop/github/setup";

const llmModeQuery = convexQuery(api.llmGateway.mode, {});

const DesktopGithubSetup = () => (
  <EmptyState
    description="Handoff creates a private GitHub App on your account in your browser, then you install it on the repositories agents may work on. Come back here once it's installed."
    icon={Settings01Icon}
    title="Connect GitHub"
  >
    <Button asChild size="sm">
      <a
        href={DESKTOP_GITHUB_SETUP_URL}
        rel="noopener noreferrer"
        target="_blank"
      >
        Create GitHub App
      </a>
    </Button>
  </EmptyState>
);

const NotConfigured = ({ canManage }: { canManage: boolean }) => {
  const { data: mode } = useQuery(llmModeQuery);
  if (canManage && mode?.desktop) {
    return <DesktopGithubSetup />;
  }
  return <NotConfiguredHint canManage={canManage} />;
};

const NotConfiguredHint = ({ canManage }: { canManage: boolean }) => (
  <EmptyState
    description={
      canManage ? (
        <>
          This deployment has no GitHub App credentials yet. Run{" "}
          <code className="bg-surface-2 rounded-[4px] px-1 font-mono text-xs">
            bun run setup:github-app
          </code>{" "}
          to create one, or follow the README.
        </>
      ) : (
        "This deployment has no GitHub App yet. Ask whoever runs Handoff to set it up."
      )
    }
    icon={Settings01Icon}
    title="GitHub isn't set up on this deployment"
  />
);

const ConnectGithub = ({
  canManage,
  connecting,
  onConnect,
}: {
  canManage: boolean;
  connecting: boolean;
  onConnect: () => void;
}) => (
  <EmptyState
    description={
      canManage
        ? "Install the Handoff GitHub App on your account or organization, then pick the repositories agents can work on."
        : "Ask a workspace admin to connect GitHub, then pick the repositories agents can work on."
    }
    icon={FolderGitIcon}
    title="Connect GitHub"
  >
    {canManage ? (
      <Button disabled={connecting} onClick={onConnect}>
        {connecting ? <Spinner /> : <IntegrationIcon name="github" size={14} />}
        Connect GitHub
      </Button>
    ) : null}
  </EmptyState>
);

const Body = ({
  overview,
  connecting,
  onConnect,
  onAdd,
}: {
  connecting: boolean;
  onAdd: () => void;
  onConnect: () => void;
  overview: RepositoriesOverview;
}) => {
  const { canManage, installations, repositories } = overview;
  if (!overview.configured) {
    return <NotConfigured canManage={canManage} />;
  }
  if (installations.length === 0) {
    return (
      <ConnectGithub
        canManage={canManage}
        connecting={connecting}
        onConnect={onConnect}
      />
    );
  }
  const accounts = (
    <GithubAccounts
      canManage={canManage}
      connecting={connecting}
      installations={installations}
      onConnect={onConnect}
    />
  );
  if (repositories.length === 0) {
    return (
      <>
        <div className="rounded-xl border">
          <EmptyState
            description={
              canManage
                ? "Pick the repositories agents can clone into their sandboxes."
                : "Ask a workspace admin to add the repositories agents can work on."
            }
            icon={FolderGitIcon}
            title="Add your first repository"
          >
            {canManage ? (
              <Button onClick={onAdd} size="sm">
                <Icon icon={Add01Icon} />
                Add repositories
              </Button>
            ) : null}
          </EmptyState>
        </div>
        {accounts}
      </>
    );
  }
  return (
    <>
      <SectionEyebrow count={repositories.length} title="Repositories" />
      <div className={GRID}>
        {repositories.map((repo, index) => (
          <RepoCard index={index} key={repo._id} repo={repo} />
        ))}
      </div>
      {accounts}
    </>
  );
};

function RepositoriesPage() {
  const { repo: repoId, github, reason, add } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  useRefreshRepositories(repoId);
  const { start: connect, pending: connecting } = useStartGithubInstall();
  const [addOpen, setAddOpen] = useState(false);
  const handledReturn = useRef(false);

  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );
  const openAdd = useCallback(() => setAddOpen(true), []);

  // Back from GitHub's install screen: say how it went once, then drop the
  // params so a reload doesn't repeat it.
  useEffect(() => {
    if (!github || handledReturn.current) {
      return;
    }
    handledReturn.current = true;
    if (github === "connected") {
      toast.success("GitHub connected");
      setAddOpen(true);
    } else if (reason === "requested") {
      toast.info(
        "Install requested. An owner of that GitHub organization needs to approve it."
      );
    } else {
      toast.error(
        installErrors[isInstallErrorReason(reason) ? reason : "failed"]
      );
    }
    navigate({
      search: (prev) => ({ repo: prev.repo }),
      replace: true,
      resetScroll: false,
    });
  }, [github, reason, navigate]);

  // `?add=true`: open the picker once GitHub is connected (otherwise the
  // page's own connect step shows), then drop the param like a reload would.
  useEffect(() => {
    if (!add || overview === undefined) {
      return;
    }
    if (
      overview?.canManage &&
      overview.configured &&
      overview.installations.length > 0
    ) {
      setAddOpen(true);
    }
    navigate({
      search: (prev) => ({ repo: prev.repo }),
      replace: true,
      resetScroll: false,
    });
  }, [add, overview, navigate]);

  const repositories = overview?.repositories;
  const selected = repositories?.find((repo) => repo._id === repoId);

  // A `?repo=` that isn't in this workspace (removed, or a stale link).
  useEffect(() => {
    if (repoId && repositories && !selected) {
      closeSheet();
    }
  }, [repoId, repositories, selected, closeSheet]);

  const canManage = overview?.canManage ?? false;
  const showAdd =
    canManage &&
    overview?.configured === true &&
    overview.installations.length > 0 &&
    overview.repositories.length > 0;

  const renderBody = () => {
    if (overview === undefined) {
      return <PageSkeleton />;
    }
    if (overview === null) {
      return (
        <EmptyState
          description="Pick or create a workspace to connect repositories."
          icon={FolderGitIcon}
          title="No workspace selected"
        />
      );
    }
    return (
      <Body
        connecting={connecting}
        onAdd={openAdd}
        onConnect={connect}
        overview={overview}
      />
    );
  };

  return (
    <SettingsPage
      actions={
        showAdd ? (
          <Button onClick={openAdd}>
            <Icon icon={Add01Icon} />
            Add repositories
          </Button>
        ) : undefined
      }
      description={SUBTITLE}
      title="Repositories"
      wide
    >
      {renderBody()}
      <RepoSheet
        canManage={canManage}
        onClose={closeSheet}
        repo={selected}
        runtimeConfigured={overview?.runtimeConfigured ?? false}
      />
      {canManage ? (
        <AddRepositoriesDialog
          connecting={connecting}
          onConnectAnother={connect}
          onOpenChange={setAddOpen}
          open={addOpen}
        />
      ) : null}
    </SettingsPage>
  );
}
