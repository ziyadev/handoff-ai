import { useRouteContext } from "@tanstack/react-router";

/**
 * Auth state from the root route's `beforeLoad`. Non-strict so it also works
 * from the root `notFoundComponent`, where the root context type omits it.
 */
export const useIsAuthenticated = (): boolean =>
  useRouteContext({
    strict: false,
    select: (context) => context.isAuthenticated === true,
  });
