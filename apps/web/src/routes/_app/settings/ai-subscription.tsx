import { createFileRoute, redirect } from "@tanstack/react-router";

// AI subscription is part of AI accounts now: one place per AI account.
export const Route = createFileRoute("/_app/settings/ai-subscription")({
  beforeLoad: () => {
    throw redirect({ replace: true, to: "/settings/ai-accounts" });
  },
});
