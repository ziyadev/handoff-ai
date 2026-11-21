import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { authComponent, createAuth } from "./auth";
import { GITHUB_SETUP_PATH, handleGithubSetup } from "./githubApp";
import {
  HARNESS_CALLBACK_PATH,
  handleHarnessCallback,
} from "./harnessCallback";
import { CALLBACK_PATH, handleOAuthCallback } from "./integrationOAuth";
import { handleMcpRequest, MCP_PATH, methodNotAllowed } from "./mcpServer";
import {
  handleGithubDelivery,
  handleSignalDelivery,
  SIGNALS_GITHUB_PATH,
  SIGNALS_IN_PREFIX,
} from "./signalIngest";

const http = httpRouter();

// Better Auth endpoints at /api/auth/* on the deployment's .convex.site URL.
// The web app proxies same-origin /api/auth/* requests here (routes/api/auth/$.ts).
authComponent.registerRoutes(http, createAuth);

// OAuth redirect target for integration sign-ins (opened in a popup).
http.route({
  path: CALLBACK_PATH,
  method: "GET",
  handler: httpAction(handleOAuthCallback),
});

// GitHub App post-install redirect (Setup URL + OAuth callback URL).
http.route({
  path: GITHUB_SETUP_PATH,
  method: "GET",
  handler: httpAction(handleGithubSetup),
});

// Harness login progress from the runtime Worker (bearer SERVICE_SECRET).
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
  handler: httpAction(handleSignalDelivery),
});
http.route({
  path: SIGNALS_GITHUB_PATH,
  method: "POST",
  handler: httpAction(handleGithubDelivery),
});

// The Handoff MCP server (mcpServer.ts): stateless streamable HTTP, bearer
// API tokens. No SSE stream or sessions, so GET and DELETE answer 405.
http.route({
  path: MCP_PATH,
  method: "POST",
  handler: httpAction(handleMcpRequest),
});
for (const method of ["GET", "DELETE"] as const) {
  http.route({
    path: MCP_PATH,
    method,
    handler: httpAction(() => Promise.resolve(methodNotAllowed())),
  });
}

export default http;
