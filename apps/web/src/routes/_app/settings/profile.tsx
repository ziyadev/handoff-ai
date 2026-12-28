import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { AvatarField } from "#/components/settings/account/avatar-field.tsx";
import { ChangeEmailDialog } from "#/components/settings/account/change-email-dialog.tsx";
import { ChangePasswordForm } from "#/components/settings/account/change-password-form.tsx";
import { DeleteAccountDialog } from "#/components/settings/account/delete-account-dialog.tsx";
import { NameForm } from "#/components/settings/account/name-form.tsx";
import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { OwnershipSheet } from "#/components/settings/workspace/ownership-sheet.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { currentUserQuery } from "#/lib/auth-user.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { onboardingSavedQuery } from "#/lib/onboarding.ts";
import {
  availabilityLabel,
  memberProfileQuery,
  useNowMinute,
} from "#/lib/ownership.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/settings/profile")({
  head: () => ({ meta: seo({ title: "Profile" }) }),
  component: ProfilePage,
});

// Routing work to people by what they own needs teammates: web only.
const WhatYouOwn = () => {
  const now = useNowMinute();
  const { data: profile } = useQuery(memberProfileQuery(undefined, now));
  const [open, setOpen] = useState(false);
  const openSheet = useCallback(() => setOpen(true), []);
  if (!profile || profile.isGuest) {
    return null;
  }
  const state = profile.away ? "Away" : availabilityLabel[profile.availability];
  return (
    <SettingsSection title="What you own">
      <SettingsRow
        description={
          profile.owns.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1.5">
              {profile.owns.map((chip) => (
                <span
                  className="bg-surface-2 rounded-md px-1.5 py-px font-mono text-xs"
                  key={chip}
                >
                  {chip}
                </span>
              ))}
            </span>
          ) : (
            "Nothing yet. Tell Handoff what you own so work can be routed to you."
          )
        }
        title="Ownership and availability"
      >
        <Button onClick={openSheet} size="sm" variant="secondary">
          Edit what you own
        </Button>
      </SettingsRow>
      <SettingsRow
        className="border-b-0"
        description={`${state}. Load ${profile.loadText}.`}
        title="Workload"
      />
      <OwnershipSheet onOpenChange={setOpen} open={open} />
    </SettingsSection>
  );
};

/** Desktop: a Password row whose form opens in place, like a native pane. */
const PasswordSection = () => {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  return (
    <SettingsSection title="Password">
      <SettingsRow
        description="Unlocks Handoff on this computer. Use one you don't use anywhere else."
        title="Password"
      >
        <Button
          aria-expanded={open}
          onClick={toggle}
          size="sm"
          variant="secondary"
        >
          {open ? "Cancel" : "Change password"}
        </Button>
      </SettingsRow>
      {open ? <ChangePasswordForm /> : null}
    </SettingsSection>
  );
};

/** Nobody verifies an address in the desktop app: it is only a sign-in name. */
const EmailBadge = ({ verified }: { verified: boolean }) => {
  if (IS_DESKTOP) {
    return null;
  }
  return verified ? (
    <Badge variant="green">Verified</Badge>
  ) : (
    <Badge>Unverified</Badge>
  );
};

/** The desktop account's own sign-in address ends with this. */
const PLACEHOLDER_EMAIL_DOMAIN = "@handoff.local";

function ProfilePage() {
  // Preloaded by the _app loader; reactive (Convex query), so every change
  // below re-renders this page, the user menu and the dashboard greeting.
  const { data: user } = useSuspenseQuery(currentUserQuery);
  const { data: saved } = useQuery(onboardingSavedQuery);
  if (!user) {
    return null;
  }
  const displayName = user.name?.trim() || user.email;
  // The desktop account signs in with a placeholder address: show the email
  // the person gave in onboarding instead.
  const shownEmail =
    IS_DESKTOP && user.email.endsWith(PLACEHOLDER_EMAIL_DOMAIN) && saved?.email
      ? saved.email
      : user.email;

  return (
    <SettingsPage
      description={
        IS_DESKTOP
          ? "Your name, picture and how you sign in to Handoff."
          : "How you appear in Handoff."
      }
      title="Profile"
    >
      <SettingsSection title="Personal info">
        <div className="border-divider border-b py-3.5">
          <AvatarField
            id={user._id}
            image={user.image ?? null}
            name={displayName}
          />
        </div>
        <div className="border-divider border-b py-3.5">
          {/* key: reset the form when the name changes elsewhere. */}
          <NameForm key={user.name} name={user.name ?? ""} />
        </div>
        <SettingsRow
          description={
            <span className="inline-flex flex-wrap items-center gap-2">
              <span className="text-foreground">{shownEmail}</span>
              <EmailBadge verified={user.emailVerified} />
            </span>
          }
          title="Email"
        >
          <ChangeEmailDialog
            email={user.email}
            emailVerified={user.emailVerified}
          />
        </SettingsRow>
      </SettingsSection>

      {IS_DESKTOP ? (
        // Security (sessions, linked accounts) is web only; the password
        // that unlocks the app lives here.
        <PasswordSection />
      ) : (
        <WhatYouOwn />
      )}

      <SettingsSection title="Danger zone" tone="danger">
        <SettingsRow
          className="border-b-0"
          description="Permanently delete your account and all of its data. This can't be undone."
          title="Delete account"
        >
          <DeleteAccountDialog email={user.email} />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
