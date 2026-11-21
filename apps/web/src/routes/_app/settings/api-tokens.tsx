import { createFileRoute } from "@tanstack/react-router";
import {
  ApiTokenList,
  apiTokensQuery,
  CreateTokenButton,
  McpConnectInfo,
  mcpEndpointQuery,
} from "#/components/settings/api-tokens.tsx";
import {
  SettingsPage,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/settings/api-tokens")({
  head: () => ({ meta: seo({ title: "API tokens" }) }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(apiTokensQuery),
      context.queryClient.ensureQueryData(mcpEndpointQuery),
    ]),
  component: ApiTokensPage,
});

function ApiTokensPage() {
  return (
    <SettingsPage
      actions={<CreateTokenButton />}
      description="Use this workspace from Claude Code or any MCP client. Tokens act as you, within what your role allows."
      title="API tokens"
    >
      <SettingsSection
        description="Only a token's first characters are shown after it's created."
        title="Your tokens"
      >
        <ApiTokenList />
      </SettingsSection>
      <SettingsSection
        description="Paste the command with your token to add Handoff as an MCP server."
        title="Connect a client"
      >
        <McpConnectInfo />
      </SettingsSection>
    </SettingsPage>
  );
}
