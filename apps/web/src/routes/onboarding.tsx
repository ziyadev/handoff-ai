import { createFileRoute, redirect } from "@tanstack/react-router";
import { OnboardingFlow } from "#/components/onboarding/onboarding-flow.tsx";
import { requireAuth } from "#/lib/auth-guard.ts";
import { currentUserQuery } from "#/lib/auth-user.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { harnessConnectionsQuery } from "#/lib/harnesses.ts";
import { prefetch } from "#/lib/route-data.ts";

// The desktop app's first run (lib/onboarding.ts): its own small window, no
// sidebar or app shell. Not a page of the website: the web app goes Home.
export const Route = createFileRoute("/onboarding")({
  beforeLoad: (args) => {
    if (!IS_DESKTOP) {
      throw redirect({ to: "/dashboard" });
    }
    requireAuth(args);
  },
  head: () => ({
    meta: [
      { title: "Welcome to Handoff" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  loader: ({ context: { queryClient } }) => {
    prefetch(queryClient, currentUserQuery, harnessConnectionsQuery);
  },
  component: OnboardingFlow,
});
