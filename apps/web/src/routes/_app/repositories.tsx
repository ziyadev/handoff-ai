import { createFileRoute, redirect } from "@tanstack/react-router";

// Repositories moved into Settings. Keep old links working, including
// `?repo=<id>`, `?add=true` and GitHub's install return (`?github=…`).
export const Route = createFileRoute("/_app/repositories")({
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/settings/repositories", search, replace: true });
  },
});
