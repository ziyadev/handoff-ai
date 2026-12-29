import type { PublicHttpAction, RoutableMethod } from "convex/server";
import { httpRouter } from "convex/server";
import { authComponent, createAuth } from "./auth";

// Better Auth's HTTP endpoints, loaded only by the requests that need them
// (http.ts imports this module on the first /api/auth/* request): Better
// Auth and its dependencies are most of the deployment's code, and every
// other HTTP request (the runtime's run callbacks above all) would otherwise
// evaluate them before running.
//
// The component registers its routes (origin checks included) on a router of
// its own here; http.ts forwards each request to the matching one.

const authRouter = httpRouter();
authComponent.registerRoutes(authRouter, createAuth);

/** What Convex calls to run a registered HTTP action (convex/server). */
interface InvokableHttpAction {
  invokeHttpAction: (request: Request) => Promise<Response>;
}

const isInvokable = (
  action: PublicHttpAction
): action is PublicHttpAction & InvokableHttpAction =>
  typeof (action as Partial<InvokableHttpAction>).invokeHttpAction ===
  "function";

const ROUTABLE: readonly RoutableMethod[] = [
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "OPTIONS",
  "PATCH",
];

const routableMethod = (method: string): RoutableMethod | undefined =>
  ROUTABLE.find((candidate) => candidate === method);

/** One /api/auth/* (or OpenID discovery) request, as Better Auth's route. */
export const handleAuthRequest = async (
  request: Request
): Promise<Response> => {
  const method = routableMethod(request.method);
  const match = method
    ? authRouter.lookup(new URL(request.url).pathname, method)
    : null;
  if (!(match && isInvokable(match[0]))) {
    return new Response("No matching routes found", { status: 404 });
  }
  return await match[0].invokeHttpAction(request);
};
