import { createFileRoute, redirect } from "@tanstack/react-router";

// Harnesses moved into Settings. Keep old links (and `?harness=<id>` deep
// links to the connect sheet) working by forwarding the search params.
export const Route = createFileRoute("/_app/harnesses")({
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/harnesses", search, replace: true });
  },
});
