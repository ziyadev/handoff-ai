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
            "Disallow: /review",
            "Disallow: /runs",
            "Disallow: /threads",
            "Disallow: /projects",
            "Disallow: /agents",
            "Disallow: /harnesses",
            "Disallow: /views",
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
