import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { authComponent, createAuth } from "./auth";
import { CALLBACK_PATH, handleOAuthCallback } from "./integrationOAuth";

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

export default http;
