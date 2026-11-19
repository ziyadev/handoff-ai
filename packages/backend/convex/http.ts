import { httpRouter } from "convex/server";
import { authComponent, createAuth } from "./auth";

const http = httpRouter();

// Better Auth endpoints at /api/auth/* on the deployment's .convex.site URL.
// The web app proxies same-origin /api/auth/* requests here (routes/api/auth/$.ts).
authComponent.registerRoutes(http, createAuth);

export default http;
