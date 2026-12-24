import { createFileRoute } from "@tanstack/react-router";
import { TeamPage } from "#/components/site/pages/team-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/team")({
  head: () => pageHead(PUBLIC_PAGES.team),
  component: TeamPage,
});
