import { createFileRoute } from "@tanstack/react-router";
import { ChangelogPage } from "#/components/site/pages/changelog-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/changelog")({
  head: () => pageHead(PUBLIC_PAGES.changelog),
  component: ChangelogPage,
});
