import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import { HomeView } from "#/components/home/home-view.tsx";
import { HOME_QUERIES } from "#/lib/home-cards.ts";
import { preload } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";

interface HomeSearch {
  /** Set by "New task" (`C`, + New, sidebar, palette) to focus the composer. */
  compose?: 1;
  /** With `compose`: preselect this orchestrator (slug), e.g. "Hand off work". */
  orchestrator?: string;
  /** With `compose`: preselect the orchestrator that owns this role (slug). */
  role?: string;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/u;

const slugParam = (value: unknown): string | undefined =>
  typeof value === "string" && SLUG.test(value) ? value : undefined;

export const Route = createFileRoute("/_app/threads/new")({
  validateSearch: (search: Record<string, unknown>): HomeSearch => {
    if (!(search.compose === 1 || search.compose === "1")) {
      return {};
    }
    const orchestrator = slugParam(search.orchestrator);
    const role = slugParam(search.role);
    return {
      compose: 1,
      ...(orchestrator ? { orchestrator } : {}),
      ...(role ? { role } : {}),
    };
  },
  head: () => ({ meta: seo({ title: "New task" }) }),
  // The cards show their own loading and error states, so a click opens Home
  // at once; only the server waits, to send the filled page.
  loader: ({ context: { queryClient } }) =>
    preload(queryClient, ...HOME_QUERIES),
  component: HomePage,
});

function HomePage() {
  const { compose, orchestrator, role } = Route.useSearch();
  const navigate = Route.useNavigate();
  const onComposed = useCallback(() => {
    navigate({ search: {}, replace: true });
  }, [navigate]);
  return (
    <HomeView
      compose={compose === 1}
      onComposed={onComposed}
      orchestrator={orchestrator}
      role={role}
    />
  );
}
