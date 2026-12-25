import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { FormAlert, SubmitButton } from "#/components/auth/auth-controls.tsx";
import { AuthLayout } from "#/components/auth/auth-layout.tsx";
import { WorkspaceIcon } from "#/components/settings/workspace/workspace-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { authClient, signOut } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { DEFAULT_AUTHED_PATH, requireAuth } from "#/lib/auth-guard.ts";
import { currentUserQuery } from "#/lib/auth-user.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { PUBLIC_PAGES, pageHead, siteHost } from "#/lib/seo.ts";
import { setActiveWorkspace } from "#/lib/workspace.ts";

const invitationQuery = (invitationId: string) =>
  convexQuery(api.workspaces.invitation, { invitationId });

// Invitation link from the email (sendInvitationEmail in convex/auth.ts).
// Signed-out visitors go to /sign-in?redirect=/invite/<id> (sign-up keeps the
// redirect too) and come back here to accept with the invited address.
export const Route = createFileRoute("/invite/$invitationId")({
  beforeLoad: (args) => {
    // One person per computer: the desktop app has no invitations.
    if (IS_DESKTOP) {
      throw redirect({ href: DEFAULT_AUTHED_PATH });
    }
    requireAuth(args);
  },
  head: () => pageHead(PUBLIC_PAGES.invite),
  loader: ({ context, params }) =>
    Promise.all([
      context.queryClient.ensureQueryData(invitationQuery(params.invitationId)),
      context.queryClient.ensureQueryData(currentUserQuery),
    ]),
  component: InvitePage,
});

const StateCard = ({
  title,
  description,
}: {
  description: string;
  title: string;
}) => (
  <AuthLayout description={description} title={title}>
    <Button asChild className="w-full" size="lg" variant="secondary">
      <Link to={DEFAULT_AUTHED_PATH}>Go to Handoff</Link>
    </Button>
  </AuthLayout>
);

function InvitePage() {
  const { invitationId } = Route.useParams();
  const navigate = useNavigate();
  const { data: invitation } = useQuery(invitationQuery(invitationId));
  const { data: user } = useQuery(currentUserQuery);
  const [pending, setPending] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState<string>();

  const accept = useCallback(async () => {
    setPending("accept");
    setError(undefined);
    const { error: acceptError } =
      await authClient.organization.acceptInvitation({ invitationId });
    if (acceptError) {
      setPending(null);
      setError(authErrorMessage(acceptError));
      return;
    }
    toast.success(
      invitation ? `Welcome to ${invitation.workspace.name}` : "Joined"
    );
    await navigate({ to: DEFAULT_AUTHED_PATH });
  }, [invitationId, invitation, navigate]);

  const decline = useCallback(async () => {
    setPending("decline");
    setError(undefined);
    const { error: declineError } =
      await authClient.organization.rejectInvitation({ invitationId });
    if (declineError) {
      setPending(null);
      setError(authErrorMessage(declineError));
      return;
    }
    toast("Invitation declined");
    await navigate({ to: DEFAULT_AUTHED_PATH });
  }, [invitationId, navigate]);

  const openWorkspace = useCallback(async () => {
    if (invitation && (await setActiveWorkspace(invitation.workspace.id))) {
      await navigate({ to: DEFAULT_AUTHED_PATH });
    }
  }, [invitation, navigate]);

  const switchAccount = useCallback(() => {
    signOut(
      `/sign-in?redirect=${encodeURIComponent(`/invite/${invitationId}`)}`
    );
  }, [invitationId]);

  // Preloaded by the loader, so `undefined` only means "still loading".
  if (invitation === undefined) {
    return (
      <AuthLayout title="Workspace invitation">
        <Skeleton className="h-24 w-full" />
      </AuthLayout>
    );
  }

  if (!invitation) {
    return (
      <StateCard
        description="This invitation link is invalid or was cancelled."
        title="Invitation not found"
      />
    );
  }

  const { workspace } = invitation;

  if (invitation.isMember) {
    return (
      <AuthLayout
        description={`You're already a member of ${workspace.name}.`}
        title="You're in"
      >
        <Button className="w-full" onClick={openWorkspace} size="lg">
          Open {workspace.name}
        </Button>
      </AuthLayout>
    );
  }

  const expired = invitation.expiresAt <= Date.now();
  if (invitation.status !== "pending" || expired) {
    return (
      <StateCard
        description={`This invitation to ${workspace.name} has ${expired ? "expired" : `been ${invitation.status}`}. Ask ${invitation.inviterName} to send a new one.`}
        title="Invitation no longer valid"
      />
    );
  }

  if (!invitation.isRecipient) {
    return (
      <AuthLayout
        description={`This invitation was sent to ${invitation.email}, but you're signed in as ${user?.email ?? "another account"}.`}
        title="Wrong account"
      >
        <Button
          className="w-full"
          onClick={switchAccount}
          size="lg"
          variant="secondary"
        >
          Sign in with another account
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      description={`${invitation.inviterName} invited you to join as ${invitation.roleLabel}.`}
      title={`Join ${workspace.name}`}
    >
      <div className="flex flex-col gap-4">
        <div className="bg-surface-2 flex items-center gap-3 rounded-lg px-3 py-3">
          <WorkspaceIcon
            logo={workspace.logo}
            name={workspace.name}
            size={36}
          />
          <div className="min-w-0">
            <div className="truncate text-base font-semibold">
              {workspace.name}
            </div>
            <div className="text-fg-3 truncate text-xs">
              {siteHost}/{workspace.slug} · invited as {invitation.email}
            </div>
          </div>
        </div>
        {error ? <FormAlert>{error}</FormAlert> : null}
        <SubmitButton
          disabled={pending !== null}
          onClick={accept}
          pending={pending === "accept"}
          type="button"
        >
          Accept invitation
        </SubmitButton>
        <Button
          className="w-full"
          disabled={pending !== null}
          onClick={decline}
          size="lg"
          variant="ghost"
        >
          {pending === "decline" ? "Declining…" : "Decline"}
        </Button>
      </div>
    </AuthLayout>
  );
}
