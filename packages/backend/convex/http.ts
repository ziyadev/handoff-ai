import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { handleHarnessCallback } from "./harnessCallback";
import {
  AUTH_BASE_PATH,
  CUSTOMER_INBOX_WHATSAPP_PREFIX,
  GITHUB_SETUP_PATH,
  HARNESS_CALLBACK_PATH,
  MCP_PATH,
  OAUTH_CALLBACK_PATH,
  SIGNALS_GITHUB_PATH,
  SIGNALS_IN_PREFIX,
} from "./httpPaths";

// Every HTTP request evaluates this module and what it imports, so it
// imports only the runtime's callback handler (small, and on the path of
// every agent's live progress). The other handlers are imported by the
// requests that use them: Better Auth alone is megabytes of code.

const http = httpRouter();

// Better Auth endpoints at /api/auth/* on the deployment's .convex.site URL
// (authHttp.ts). The web app proxies same-origin /api/auth/* requests here
// (routes/api/auth/$.ts).
const authHandler = httpAction(async (_ctx, request) => {
  const { handleAuthRequest } = await import("./authHttp");
  return await handleAuthRequest(request);
});
http.route({
  path: "/.well-known/openid-configuration",
  method: "GET",
  handler: authHandler,
});
for (const method of ["GET", "POST"] as const) {
  http.route({
    pathPrefix: `${AUTH_BASE_PATH}/`,
    method,
    handler: authHandler,
  });
}

// OAuth redirect target for integration sign-ins (opened in a popup).
http.route({
  path: OAUTH_CALLBACK_PATH,
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const { handleOAuthCallback } = await import("./integrationOAuth");
    return await handleOAuthCallback(ctx, request);
  }),
});

// GitHub App post-install redirect (Setup URL + OAuth callback URL).
http.route({
  path: GITHUB_SETUP_PATH,
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const { handleGithubSetup } = await import("./githubApp");
    return await handleGithubSetup(ctx, request);
  }),
});

// Runtime callbacks: logins, repo prep and agent runs (bearer SERVICE_SECRET).
http.route({
  path: HARNESS_CALLBACK_PATH,
  method: "POST",
  handler: httpAction(handleHarnessCallback),
});

// Signal deliveries (docs/signals-design.md): per-source webhooks at
// /signals/in/<publicId>, and the GitHub App webhook.
http.route({
  pathPrefix: SIGNALS_IN_PREFIX,
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const { handleSignalDelivery } = await import("./signalIngest");
    return await handleSignalDelivery(ctx, request);
  }),
});
http.route({
  path: SIGNALS_GITHUB_PATH,
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const { handleGithubDelivery } = await import("./signalIngest");
    return await handleGithubDelivery(ctx, request);
  }),
});

// WhatsApp Business webhooks per customer inbox connection
// (customerInboxWebhook.ts): Meta's URL check (GET) and messages (POST).
http.route({
  pathPrefix: CUSTOMER_INBOX_WHATSAPP_PREFIX,
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const { handleWhatsappVerify } = await import("./customerInboxWebhook");
    return await handleWhatsappVerify(ctx, request);
  }),
});
http.route({
  pathPrefix: CUSTOMER_INBOX_WHATSAPP_PREFIX,
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const { handleWhatsappDelivery } = await import("./customerInboxWebhook");
    return await handleWhatsappDelivery(ctx, request);
  }),
});

// The Handoff MCP server (mcpServer.ts): stateless streamable HTTP, bearer
// API tokens. No SSE stream or sessions, so GET and DELETE answer 405.
http.route({
  path: MCP_PATH,
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const { handleMcpRequest } = await import("./mcpServer");
    return await handleMcpRequest(ctx, request);
  }),
});
for (const method of ["GET", "DELETE"] as const) {
  http.route({
    path: MCP_PATH,
    method,
    handler: httpAction(async () => {
      const { methodNotAllowed } = await import("./mcpServer");
      return methodNotAllowed();
    }),
  });
}

export default http;
