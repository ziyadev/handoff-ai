import { createFileRoute } from "@tanstack/react-router";
import { BrandPage } from "#/components/site/pages/brand-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/brand")({
  head: () => pageHead(PUBLIC_PAGES.brand),
  component: BrandPage,
});
