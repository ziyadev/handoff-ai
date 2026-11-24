import { createFileRoute } from "@tanstack/react-router";
import { pageTitle } from "#/components/nav-items.ts";
import { siteUrl } from "#/lib/seo.ts";

/** Signed-in routes not listed in `pageTitle`, plus public pages that are noindex. */
const EXTRA_DISALLOWED = [
  "/api/",
  "/invite/",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/sessions",
  "/integrations",
  "/orchestrator",
  // Old paths that now redirect into /settings.
  "/harnesses",
  "/repositories",
] as const;

// `/privacy` and `/terms` are deliberately not disallowed: they carry a
// noindex meta tag, which crawlers can only honour if they may fetch the page.
const appSegments = Object.keys(pageTitle).map(
  (path) => `/${path.split("/")[1]}`
);

const disallowed = [...new Set([...appSegments, ...EXTRA_DISALLOWED])];

export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: {
      GET: () =>
        new Response(
          [
            "User-agent: *",
            "Allow: /$",
            "Allow: /sign-in",
            "Allow: /sign-up",
            ...disallowed.map((path) => `Disallow: ${path}`),
            "",
            `Sitemap: ${siteUrl}/sitemap.xml`,
            "",
          ].join("\n"),
          { headers: { "Content-Type": "text/plain; charset=utf-8" } }
        ),
    },
  },
});
