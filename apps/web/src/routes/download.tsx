import { createFileRoute } from "@tanstack/react-router";
import { DownloadPage } from "#/components/site/pages/download-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/download")({
  head: () => pageHead(PUBLIC_PAGES.download),
  component: DownloadPage,
});
