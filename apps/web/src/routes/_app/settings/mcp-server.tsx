import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { PageData } from "#/components/page-data.tsx";
import {
  McpClientSetup,
  McpEndpointCard,
  McpToolList,
} from "#/components/settings/mcp-server.tsx";
import {
  SettingsNote,
  SettingsPage,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import {
  apiTokensQuery,
  clearRevealedToken,
  mcpEndpointQuery,
  mcpToolsQuery,
} from "#/lib/api-tokens.ts";
import type { McpClientId } from "#/lib/mcp-clients.ts";
import { isMcpClientId } from "#/lib/mcp-clients.ts";
import { prefetch } from "#/lib/route-data.ts";
import { searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";

const DEFAULT_CLIENT: McpClientId = "claude-code";
const LINK = "text-primary underline-offset-3 hover:underline";

const PAGE_QUERIES = [apiTokensQuery, mcpEndpointQuery, mcpToolsQuery];

export const Route = createFileRoute("/_app/settings/mcp-server")({
  // `?client=<id>` picks the setup guide, so a guide can be linked to.
  validateSearch: searchParams({
    client: textParam,
  }),
  head: () => ({ meta: seo({ title: "MCP server" }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  // A just-created token's secret only stays in the snippets on this page.
  onLeave: clearRevealedToken,
  component: McpServerPageRoute,
});

function McpServerPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <McpServerPage />
    </PageData>
  );
}

function McpServerPage() {
  const { client: linked } = Route.useSearch();
  const client = linked && isMcpClientId(linked) ? linked : DEFAULT_CLIENT;
  const navigate = useNavigate({ from: Route.fullPath });
  const onClientChange = useCallback(
    (next: McpClientId) =>
      navigate({
        search: { client: next === DEFAULT_CLIENT ? undefined : next },
        replace: true,
        resetScroll: false,
      }),
    [navigate]
  );
  return (
    <SettingsPage
      description={
        <>
          Use this workspace from Claude Code, Cursor and other AI clients. They
          connect to Handoff's own MCP server with one of your{" "}
          <Link className={LINK} to="/settings/api-tokens">
            API tokens
          </Link>
          .
        </>
      }
      title="Connect AI clients"
    >
      <SettingsSection
        description={
          <>
            This is the server clients connect to. For the servers your
            orchestrators call as tools, go to{" "}
            <Link className={LINK} hash="tools" to="/settings/connections">
              Connections
            </Link>
            .
          </>
        }
        title="Handoff's MCP server"
      >
        <McpEndpointCard />
      </SettingsSection>
      <SettingsSection
        description="Pick your client and follow its steps."
        title="Set up a client"
      >
        <McpClientSetup clientId={client} onClientChange={onClientChange} />
      </SettingsSection>
      <SettingsSection
        description="Every call is checked against your role, and changes are recorded in the audit log under your name."
        title="What clients can do"
      >
        <McpToolList />
        <SettingsNote className="mt-3">
          A token acts as you: a client can only do what your role allows.
          Read-only tokens never change anything, and deletions or privilege
          changes always need a person in the Handoff app.
        </SettingsNote>
      </SettingsSection>
    </SettingsPage>
  );
}
