import { createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import { getToken } from "#/lib/auth-server.ts";

/** Convex auth token for the current request (undefined when signed out). Runs on the server. */
export const getAuthToken = createServerFn({ method: "GET" }).handler(
  async () => await getToken()
);

/** Better Auth's cookie for the Convex token, over http and https. */
const TOKEN_COOKIES = [
  { name: "better-auth.convex_jwt", secure: false },
  { name: "__Secure-better-auth.convex_jwt", secure: true },
] as const;

/**
 * Clears the cached Convex token. False when the request carried none, so a
 * page that already ran on a new token isn't loaded again.
 */
export const dropCachedToken = createServerFn({ method: "POST" }).handler(
  (): boolean => {
    let dropped = false;
    for (const { name, secure } of TOKEN_COOKIES) {
      if (getCookie(name)) {
        setCookie(name, "", {
          httpOnly: true,
          maxAge: 0,
          path: "/",
          sameSite: "lax",
          secure,
        });
        dropped = true;
      }
    }
    return dropped;
  }
);
