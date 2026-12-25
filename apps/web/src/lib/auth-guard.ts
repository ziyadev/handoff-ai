import type { QueryClient } from "@tanstack/react-query";
import type { ParsedLocation } from "@tanstack/react-router";
import { redirect } from "@tanstack/react-router";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import {
  defaultPreferences,
  HOME_VIEWS,
  storedPreferencesQuery,
} from "#/lib/preferences.ts";

/** Where signed-in users land when they have no "Open on launch" preference. */
export const DEFAULT_AUTHED_PATH = "/dashboard";

/**
 * Where to send someone who just signed in with nowhere specific to go. A
 * guest-only page that bounces signed-in users to their chosen home page
 * (`redirectIfAuthenticated`), so the choice applies right after sign-in too.
 */
export const POST_SIGN_IN_PATH = "/sign-in";

interface AuthGuardArgs {
  context: { isAuthenticated: boolean; queryClient?: QueryClient };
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

const INVITE_PATH = "/invite/";

/** Someone who opened an invite link and was sent here to sign in first. */
export const comesFromInvite = (redirectTo: string | undefined): boolean =>
  redirectTo?.startsWith(INVITE_PATH) ?? false;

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

/** The user's "Open on launch" page (Settings > Preferences). */
const homePathOf = async (queryClient: QueryClient | undefined) => {
  try {
    const stored = await queryClient?.ensureQueryData(storedPreferencesQuery);
    const view = HOME_VIEWS.find((path) => path === stored?.homeView);
    return view ?? defaultPreferences.homeView;
  } catch {
    return DEFAULT_AUTHED_PATH;
  }
};

/**
 * `beforeLoad` guard for guest-only routes (sign-in, sign-up, ...): signed-in
 * users go to `?redirect=` (if safe) or their chosen home page.
 */
export const redirectIfAuthenticated = async ({
  context,
  location,
}: AuthGuardArgs) => {
  if (context.isAuthenticated) {
    const search = location.search as { redirect?: unknown };
    throw redirect({
      href:
        sanitizeRedirect(search.redirect) ??
        (await homePathOf(context.queryClient)),
    });
  }
};

/**
 * `beforeLoad` of the pages that only work by email (reset a password,
 * verify an address). The desktop app sends no email, so there they go to
 * sign-in.
 */
export const skipEmailPagesOnDesktop = (): void => {
  if (IS_DESKTOP) {
    throw redirect({ href: "/sign-in" });
  }
};

/** `redirectIfAuthenticated`, and `skipEmailPagesOnDesktop` for guests. */
export const emailPageGuard = async (args: AuthGuardArgs): Promise<void> => {
  await redirectIfAuthenticated(args);
  skipEmailPagesOnDesktop();
};
