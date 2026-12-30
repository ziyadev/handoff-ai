import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Navigate, useLocation } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { AgentsSection } from "#/components/connections/agents-section.tsx";
import { BrowserSection } from "#/components/connections/browser-section.tsx";
import { CustomerInboxSection } from "#/components/connections/customer-inbox-section.tsx";
import { GithubSection } from "#/components/connections/github-section.tsx";
import { LocalFoldersSection } from "#/components/connections/local-folders-section.tsx";
import { ToolsSection } from "#/components/connections/tools-section.tsx";
import { AI_ACCOUNTS_PATH } from "#/components/nav-items.ts";
import { PageData } from "#/components/page-data.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { harnessConnectionsQuery } from "#/lib/harnesses.ts";
import { integrationConnectionsQuery } from "#/lib/integrations.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { prefetch } from "#/lib/route-data.ts";
import {
  choiceParam,
  flagParam,
  searchParams,
  textParam,
} from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { agentRolesQuery } from "#/lib/team.ts";
import { activeWorkspaceQuery, membersQuery } from "#/lib/workspace.ts";

// Connections, in the order people need them (DESIGN.md 10.5): the AI
// accounts that do the work, the apps agents may use, where customers
// write to the business (customer messages), and (desktop) the
// web browser and the folders on this computer. The desktop app lists its
// AI accounts on their own page (Settings > AI accounts), so this is "Apps
// & folders" there.
const PAGE_TITLE = IS_DESKTOP ? "Apps & folders" : "Connections";
const PAGE_DESCRIPTION = IS_DESKTOP
  ? "The apps, customer messages, web browser and folders your agents use on this computer."
  : "What your agents can work with. Connect once; everyone in this workspace uses it.";

const PAGE_QUERIES = [
  activeWorkspaceQuery,
  repositoriesOverviewQuery,
  harnessConnectionsQuery,
  integrationConnectionsQuery,
  // Who connected an agent: reconnecting someone else's login asks first.
  membersQuery,
  // Labels "Allowed roles" in the repository sheet.
  agentRolesQuery,
];

export const Route = createFileRoute("/_app/settings/connections")({
  // `repo`, `harness` or `mcp` opens that item's sheet (`connect` jumps to
  // its connect steps), `add` the repository picker. `run` and `thread` name
  // the stopped run to continue once that agent is connected. GitHub's install screen
  // comes back with `github` and `reason`.
  validateSearch: searchParams({
    add: flagParam,
    connect: flagParam,
    github: choiceParam(["connected", "error"]),
    harness: textParam,
    mcp: textParam,
    reason: textParam,
    repo: textParam,
    run: textParam,
    thread: textParam,
  }),
  head: () => ({ meta: seo({ title: PAGE_TITLE }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: ConnectionsRoute,
});

function ConnectionsRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <ConnectionsPage />
    </PageData>
  );
}

function ConnectionsPage() {
  const { add, connect, github, harness, mcp, reason, repo, run, thread } =
    Route.useSearch();
  const navigate = Route.useNavigate();
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const hash = useLocation({ select: (location) => location.hash });

  // The sections render after the router looked for the anchor.
  useEffect(() => {
    if (hash) {
      document
        .querySelector(`#${CSS.escape(hash)}`)
        ?.scrollIntoView({ block: "start" });
    }
  }, [hash]);

  const close = useCallback(() => {
    navigate({ search: {}, resetScroll: false });
  }, [navigate]);
  const onHandled = useCallback(() => {
    navigate({
      search: (prev) => ({
        ...prev,
        add: undefined,
        github: undefined,
        reason: undefined,
      }),
      replace: true,
      resetScroll: false,
    });
  }, [navigate]);
  const onConnectChange = useCallback(
    (next: boolean) => {
      navigate({
        search: (prev) => ({ mcp: prev.mcp, connect: next || undefined }),
        resetScroll: false,
      });
    },
    [navigate]
  );

  // Desktop: an AI account's sheet (old links, sign-in prompts) opens on
  // Settings > AI accounts.
  if (IS_DESKTOP && harness) {
    return <Navigate replace search={{ harness }} to={AI_ACCOUNTS_PATH} />;
  }
  return (
    <SettingsPage description={PAGE_DESCRIPTION} title={PAGE_TITLE}>
      {IS_DESKTOP ? null : (
        <AgentsSection
          connecting={connect === true}
          harnessId={harness}
          onClose={close}
          stoppedRun={{ sessionId: run, thread }}
        />
      )}
      <ToolsSection
        connecting={connect === true}
        integrationId={mcp}
        onClose={close}
        onConnectChange={onConnectChange}
      />
      <CustomerInboxSection canManage={overview?.canManage ?? false} />
      {IS_DESKTOP ? (
        <BrowserSection canManage={overview?.canManage ?? false} />
      ) : null}
      {IS_DESKTOP ? (
        <LocalFoldersSection
          add={add === true}
          onClose={close}
          onHandled={onHandled}
          overview={overview ?? null}
          repoId={repo}
        />
      ) : (
        <GithubSection
          add={add === true}
          githubReturn={github ? { reason, result: github } : undefined}
          onClose={close}
          onHandled={onHandled}
          overview={overview ?? null}
          repoId={repo}
        />
      )}
    </SettingsPage>
  );
}
