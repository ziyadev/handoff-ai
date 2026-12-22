import { createFileRoute, redirect } from "@tanstack/react-router";

// Repositories are part of Connections now. Every search param goes along, so old
// links that open an item or carry a sign-in result keep working.
export const Route = createFileRoute("/_app/settings/repositories")({
  beforeLoad: ({ search }) => {
    throw redirect({
      hash: "github",
      replace: true,
      search,
      to: "/settings/connections",
    });
  },
});
