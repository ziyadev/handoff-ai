import { createFileRoute, Link } from "@tanstack/react-router";
import { PageData } from "#/components/page-data.tsx";
import { ApiTokenList } from "#/components/settings/api-tokens.tsx";
import {
  SettingsPage,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { apiTokensQuery } from "#/lib/api-tokens.ts";
import { prefetch } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";

const PAGE_QUERIES = [apiTokensQuery];

export const Route = createFileRoute("/_app/settings/api-tokens")({
  head: () => ({ meta: seo({ title: "API tokens" }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: ApiTokensPageRoute,
});

function ApiTokensPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <ApiTokensPage />
    </PageData>
  );
}

function ApiTokensPage() {
  return (
    <SettingsPage
      description={
        <>
          Personal tokens for Handoff's MCP server. Each one acts as you, within
          what your role allows. To use one, see{" "}
          <Link
            className="text-primary underline-offset-3 hover:underline"
            to="/settings/mcp-server"
          >
            Connect AI clients
          </Link>
          .
        </>
      }
      title="API tokens"
    >
      <SettingsSection
        description="A token's secret is shown once, when you create it. Afterwards only its first characters are."
        title="Your tokens"
      >
        <ApiTokenList />
      </SettingsSection>
    </SettingsPage>
  );
}
