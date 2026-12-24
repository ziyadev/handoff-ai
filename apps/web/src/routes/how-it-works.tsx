import { createFileRoute } from "@tanstack/react-router";
import { HowItWorksPage } from "#/components/site/pages/how-it-works-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/how-it-works")({
  head: () => pageHead(PUBLIC_PAGES.howItWorks),
  component: HowItWorksPage,
});
