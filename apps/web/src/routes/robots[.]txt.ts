import { createFileRoute } from "@tanstack/react-router";
import { siteUrl } from "#/lib/seo.ts";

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
            "Disallow: /api/",
            "Disallow: /dashboard",
            "Disallow: /inbox",
            "Disallow: /my-threads",
            "Disallow: /threads",
            "Disallow: /signals",
            "Disallow: /sessions",
            "Disallow: /repositories",
            "Disallow: /agents",
            "Disallow: /harnesses",
            "Disallow: /mcps",
            "Disallow: /integrations",
            "Disallow: /orchestrator",
            "Disallow: /settings",
            "Disallow: /forgot-password",
            "Disallow: /reset-password",
            "Disallow: /verify-email",
            "",
            `Sitemap: ${siteUrl}/sitemap.xml`,
            "",
          ].join("\n"),
          { headers: { "Content-Type": "text/plain; charset=utf-8" } }
        ),
    },
  },
});
