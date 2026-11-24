import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "zod";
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
import { MCP_CLIENT_IDS } from "#/lib/mcp-clients.ts";
import { seo } from "#/lib/seo.ts";

const DEFAULT_CLIENT: McpClientId = "claude-code";
const LINK = "text-primary underline-offset-3 hover:underline";

export const Route = createFileRoute("/_app/settings/mcp-server")({
  // `?client=<id>` picks the setup guide, so a guide can be linked to.
  validateSearch: z.object({
    client: z.enum(MCP_CLIENT_IDS).optional().catch(undefined),
  }),
  head: () => ({ meta: seo({ title: "MCP server" }) }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(apiTokensQuery),
      context.queryClient.ensureQueryData(mcpEndpointQuery),
      context.queryClient.ensureQueryData(mcpToolsQuery),
    ]),
  // A just-created token's secret only stays in the snippets on this page.
  onLeave: clearRevealedToken,
  component: McpServerPage,
});

function McpServerPage() {
  const { client = DEFAULT_CLIENT } = Route.useSearch();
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
            <Link className={LINK} to="/settings/mcps">
              MCPs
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
