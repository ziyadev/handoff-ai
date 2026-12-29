import { createFileRoute, redirect } from "@tanstack/react-router";
import { AI_ACCOUNTS_PATH } from "#/components/nav-items.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";

// Coding agents are part of Connections now (Settings > AI accounts in the
// desktop app). Every search param goes along, so old
// links that open an item or carry a sign-in result keep working.
export const Route = createFileRoute("/_app/settings/harnesses")({
  beforeLoad: ({ search }) => {
    if (IS_DESKTOP) {
      throw redirect({ replace: true, to: AI_ACCOUNTS_PATH });
    }
    throw redirect({
      hash: "agents",
      replace: true,
      search,
      to: "/settings/connections",
    });
  },
});
