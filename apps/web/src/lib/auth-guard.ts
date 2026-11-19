import type { ParsedLocation } from "@tanstack/react-router";
import { redirect } from "@tanstack/react-router";

/** Where signed-in users land by default (after sign-in, or when visiting auth pages). */
export const DEFAULT_AUTHED_PATH = "/dashboard";

interface AuthGuardArgs {
  context: { isAuthenticated: boolean };
  location: ParsedLocation;
}

/**
 * Only allows same-origin relative paths ("/x", not "//evil.com" or "https://…"),
 * to prevent open redirects through `?redirect=`.
 */
export const sanitizeRedirect = (value: unknown): string | undefined => {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.startsWith("/\\")
  ) {
    return;
  }
  return value;
};

/**
 * `beforeLoad` guard for signed-in-only routes. Redirects to
 * /sign-in?redirect=<current path> when there is no session.
 *
 * ```ts
 * export const Route = createFileRoute("/_app")({ beforeLoad: requireAuth, ... });
 * ```
 *
 * Relies on `isAuthenticated`, set in the root route's beforeLoad.
 */
export const requireAuth = ({ context, location }: AuthGuardArgs) => {
  if (!context.isAuthenticated) {
    throw redirect({
      to: "/sign-in",
      search: { redirect: location.href },
    });
  }
};

/**
 * `beforeLoad` guard for guest-only routes (sign-in, sign-up, ...): signed-in
 * users go to `?redirect=` (if safe) or the dashboard.
 */
export const redirectIfAuthenticated = ({
  context,
  location,
}: AuthGuardArgs) => {
  if (context.isAuthenticated) {
    const search = location.search as { redirect?: unknown };
    throw redirect({
      href: sanitizeRedirect(search.redirect) ?? DEFAULT_AUTHED_PATH,
    });
  }
};
