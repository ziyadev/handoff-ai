import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AiSubscriptionSettings } from "#/components/settings/ai-subscription.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { seo } from "#/lib/seo.ts";

const llmModeQuery = convexQuery(api.llmGateway.mode, {});

export const Route = createFileRoute("/_app/settings/ai-subscription")({
  head: () => ({ meta: seo({ title: "AI subscription" }) }),
  loader: ({ context }) => context.queryClient.ensureQueryData(llmModeQuery),
  component: AiSubscriptionPage,
});

function AiSubscriptionPage() {
  const { data: mode } = useQuery(llmModeQuery);
  return (
    <SettingsPage
      description="Which AI account the orchestrators think with: your Claude, ChatGPT or Google subscription, GitHub Copilot, or an API key."
      title="AI subscription"
    >
      {mode?.gateway ? (
        <AiSubscriptionSettings />
      ) : (
        <p className="text-fg-2 text-sm">
          This deployment runs its orchestrators on a server-side model key.
          Subscriptions are signed in from the desktop app.
        </p>
      )}
    </SettingsPage>
  );
}
