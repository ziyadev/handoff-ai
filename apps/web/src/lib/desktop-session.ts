import { handler } from "#/lib/auth-server.ts";

/**
 * Server-only helpers for the desktop app's own routes (routes/api/desktop):
 * whether a request comes from the signed-in window.
 */

/** Better Auth's request headers for a call made on the window's behalf. */
export const authHeaders = (request: Request, origin: string): Headers => {
  const headers = new Headers({ origin });
  for (const name of ["cookie", "user-agent"]) {
    const value = request.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  return headers;
};

export const hasSession = async (
  request: Request,
  origin: string
): Promise<boolean> => {
  if (!request.headers.get("cookie")) {
    return false;
  }
  const response = await handler(
    new Request(`${origin}/api/auth/get-session`, {
      headers: authHeaders(request, origin),
    })
  );
  const body: unknown = response.ok
    ? await response.json().catch(() => null)
    : null;
  return typeof body === "object" && body !== null && "session" in body;
};
