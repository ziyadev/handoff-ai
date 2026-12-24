import { createFileRoute } from "@tanstack/react-router";
import { FeaturesPage } from "#/components/site/pages/features-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/features")({
  head: () => pageHead(PUBLIC_PAGES.features),
  component: FeaturesPage,
});
