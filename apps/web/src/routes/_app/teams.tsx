import { createFileRoute } from "@tanstack/react-router";
import { PageData } from "#/components/page-data.tsx";
import type { TeamPageDialog } from "#/components/team/team-page.tsx";
import { TeamPage } from "#/components/team/team-page.tsx";
import { prefetch } from "#/lib/route-data.ts";
import { choiceParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { agentRolesQuery, orchestratorsQuery } from "#/lib/team.ts";
import { activeWorkspaceQuery } from "#/lib/workspace.ts";

const PAGE_QUERIES = [
  orchestratorsQuery,
  agentRolesQuery,
  activeWorkspaceQuery,
];

const TEAM_DIALOGS: readonly TeamPageDialog[] = ["agent", "team"];

export const Route = createFileRoute("/_app/teams")({
  // `?new=team` / `?new=agent[&team=<slug>]` open the create dialogs (the old
  // Settings links redirect here); `?peek=` (on _app) opens a peek.
  validateSearch: searchParams({
    new: choiceParam(TEAM_DIALOGS),
    team: textParam,
  }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  head: () => ({ meta: seo({ title: "Team" }) }),
  component: TeamRoute,
});

function TeamRoute() {
  const search = Route.useSearch();
  return (
    <PageData queries={PAGE_QUERIES}>
      <TeamPage dialog={search.new} dialogTeam={search.team} />
    </PageData>
  );
}
