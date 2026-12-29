import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useCallback } from "react";
import { CONNECTIONS_PATH } from "#/components/nav-items.ts";
import { AiAccountsSettings } from "#/components/settings/ai-accounts.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { harnessConnectionsQuery } from "#/lib/harnesses.ts";
import { prefetch } from "#/lib/route-data.ts";
import { searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";

// Settings > AI accounts (desktop app): one list of AI accounts, signed in
// once for agents and Handoff alike (components/settings/ai-accounts.tsx).
// The web app connects AI accounts under Connections.
const PAGE_TITLE = "AI accounts";

export const Route = createFileRoute("/_app/settings/ai-accounts")({
  // `harness` opens that account's agent sheet.
  validateSearch: searchParams({ harness: textParam }),
  beforeLoad: () => {
    if (!IS_DESKTOP) {
      throw redirect({ hash: "agents", to: CONNECTIONS_PATH });
    }
  },
  head: () => ({ meta: seo({ title: PAGE_TITLE }) }),
  loader: ({ context }) =>
    prefetch(
      context.queryClient,
      harnessConnectionsQuery,
      convexQuery(api.aiAccounts.handoffAccount, {})
    ),
  component: AiAccountsPage,
});

function AiAccountsPage() {
  const { harness } = Route.useSearch();
  const navigate = Route.useNavigate();
  const close = useCallback(() => {
    navigate({ search: {}, resetScroll: false });
  }, [navigate]);
  return (
    <SettingsPage
      description="Sign in once: your agents and Handoff both use it. Pick the one Handoff thinks with."
      title={PAGE_TITLE}
    >
      <AiAccountsSettings harnessId={harness} onClose={close} />
    </SettingsPage>
  );
}
