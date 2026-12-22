import { createFileRoute, redirect } from "@tanstack/react-router";

// Coding agents are part of Connections now. Every search param goes along, so old
// links that open an item or carry a sign-in result keep working.
export const Route = createFileRoute("/_app/settings/harnesses")({
  beforeLoad: ({ search }) => {
    throw redirect({
      hash: "agents",
      replace: true,
      search,
      to: "/settings/connections",
    });
  },
});
