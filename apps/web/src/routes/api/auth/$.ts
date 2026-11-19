import { createFileRoute } from "@tanstack/react-router";
import { handler } from "#/lib/auth-server.ts";

// Same-origin Better Auth endpoint: proxies every /api/auth/* request to the
// Convex deployment's HTTP actions (convex/http.ts).
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handler(request),
      POST: ({ request }) => handler(request),
    },
  },
});
