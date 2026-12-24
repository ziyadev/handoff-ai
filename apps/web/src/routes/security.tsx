import { createFileRoute } from "@tanstack/react-router";
import { SecurityPage } from "#/components/site/pages/security-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/security")({
  head: () => pageHead(PUBLIC_PAGES.security),
  component: SecurityPage,
});
