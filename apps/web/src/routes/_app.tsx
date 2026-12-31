import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { useCallback } from "react";
import { AppShell } from "#/components/app-shell.tsx";
import { ChatStage } from "#/components/chat/chat-stage.tsx";
import { SavedOutboxSender } from "#/components/saved-outbox-sender.tsx";
import { TeamCreateHost } from "#/components/team-create/team-create-host.tsx";
import { signOut } from "#/lib/auth-client.ts";
import { dropCachedToken } from "#/lib/auth-functions.ts";
import { requireAuth } from "#/lib/auth-guard.ts";
import { currentUserQuery, useCurrentUser } from "#/lib/auth-user.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { useBrowserNotifications } from "#/lib/desktop-notifications.ts";
import { useNoteTimezone } from "#/lib/note-timezone.ts";
import { ONBOARDING_PATH, onboardingStatusQuery } from "#/lib/onboarding.ts";
import { peekParam } from "#/lib/peek.ts";
import { storedPreferencesQuery } from "#/lib/preferences.ts";
import { liveOptions, settle } from "#/lib/route-data.ts";
import { searchParams } from "#/lib/search-params.ts";
import { activeWorkspaceQuery, useActiveWorkspace } from "#/lib/workspace.ts";

// Pathless layout: every signed-in page lives under `routes/_app/`.
// Signed-out visitors are redirected to /sign-in?redirect=<path>.
export const Route = createFileRoute("/_app")({
  // `?peek=role:<slug>` / `?peek=team:<slug>` on any page opens that agent's
  // or team's peek over it (lib/peek.ts, components/team/peek/).
  validateSearch: searchParams({ peek: peekParam }),
  beforeLoad: async (args) => {
    requireAuth(args);
    // Desktop: the first run goes through onboarding (routes/onboarding.tsx)
    // before the app. Unknown (backend not answering): let them in.
    if (IS_DESKTOP) {
      const status = await args.context.queryClient
        .ensureQueryData(onboardingStatusQuery)
        .catch(() => null);
      if (status?.needed) {
        throw redirect({ to: ONBOARDING_PATH });
      }
    }
  },
  // The signed-in app is never indexed.
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  // The only data a page waits for: the user (useCurrentUser() never suspends)
  // and what decides how the shell and every page draw, the role's
  // capabilities and the saved preferences. All cached after the first load.
  loader: async ({ context: { queryClient }, location }) => {
    const shell = settle(
      queryClient,
      activeWorkspaceQuery,
      storedPreferencesQuery
    );
    const user = queryClient.query(liveOptions(currentUserQuery));
    // No user on the server: the cached token outlived its session (revoked on
    // another device, or the account is gone). Load once more without it: that
    // request asks Better Auth, and lands on sign-in when there is no session.
    const isOrphaned =
      typeof document === "undefined" && !(await user.catch(() => null));
    if (isOrphaned && (await dropCachedToken())) {
      throw redirect({ href: location.href });
    }
    await Promise.all([user, shell]);
  },
  component: AppLayout,
});

function AppLayout() {
  const user = useCurrentUser();
  // Outside the desktop app: queued notifications as Web Notifications.
  useBrowserNotifications();
  // Clock times said to agents are read in this app's timezone.
  const { workspace } = useActiveWorkspace();
  useNoteTimezone(workspace?.id);
  const handleSignOut = useCallback(() => {
    signOut();
  }, []);

  return (
    <AppShell onSignOut={handleSignOut} user={user}>
      <ChatStage />
      <Outlet />
      <TeamCreateHost />
      <SavedOutboxSender />
    </AppShell>
  );
}
