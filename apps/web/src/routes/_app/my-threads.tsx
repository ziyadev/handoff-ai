import { createFileRoute, redirect } from "@tanstack/react-router";

// "My threads" is the Mine tab of Threads; keep old links, bookmarks and the
// "Open on launch" preference working.
export const Route = createFileRoute("/_app/my-threads")({
  beforeLoad: () => {
    throw redirect({ to: "/threads", search: { tab: "mine" }, replace: true });
  },
});
