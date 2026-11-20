import { createFileRoute, Outlet } from "@tanstack/react-router";
import { useCallback } from "react";
import { AppShell } from "#/components/app-shell.tsx";
import { signOut } from "#/lib/auth-client.ts";
import { requireAuth } from "#/lib/auth-guard.ts";
import { currentUserQuery, useCurrentUser } from "#/lib/auth-user.ts";

// Pathless layout: every signed-in page lives under `routes/_app/`.
// Signed-out visitors are redirected to /sign-in?redirect=<path>.
export const Route = createFileRoute("/_app")({
  beforeLoad: requireAuth,
  // The signed-in app is never indexed.
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  // Preload the user (SSR with the session token) so the shell and pages can
  // read it with useCurrentUser() without suspending.
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(currentUserQuery),
  component: AppLayout,
});

function AppLayout() {
  const user = useCurrentUser();
  const handleSignOut = useCallback(() => {
    signOut();
  }, []);

  return (
    <AppShell onSignOut={handleSignOut} user={user}>
      <Outlet />
    </AppShell>
  );
}
