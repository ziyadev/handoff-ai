import { createServerFn } from "@tanstack/react-start";
import { getToken } from "#/lib/auth-server.ts";

/** Convex auth token for the current request (undefined when signed out). Runs on the server. */
export const getAuthToken = createServerFn({ method: "GET" }).handler(
  async () => await getToken()
);
