import { createFileRoute } from "@tanstack/react-router";
import { ChangePasswordForm } from "#/components/settings/account/change-password-form.tsx";
import { LinkedAccounts } from "#/components/settings/account/linked-accounts.tsx";
import {
  RevokeOtherSessionsButton,
  SessionsList,
} from "#/components/settings/account/sessions-list.tsx";
import { webOnlySettingsPage } from "#/components/settings/settings-nav.tsx";
import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/settings/security")({
  beforeLoad: () => webOnlySettingsPage("/settings/profile"),
  head: () => ({ meta: seo({ title: "Security" }) }),
  component: SecurityPage,
});

function SecurityPage() {
  return (
    <SettingsPage
      description="Manage your password and where you're signed in."
      title="Security"
    >
      <SettingsSection
        description="Use a password you don't use anywhere else."
        title="Password"
      >
        <ChangePasswordForm />
      </SettingsSection>

      <SettingsSection
        description="Devices and browsers signed in to your account."
        title="Active sessions"
      >
        <SessionsList />
        <SettingsRow
          className="border-t border-b-0"
          description="Signs out every session except this one."
          title="Sign out other sessions"
        >
          <RevokeOtherSessionsButton />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        description="Ways you can sign in to Handoff."
        title="Sign-in methods"
      >
        <LinkedAccounts />
      </SettingsSection>
    </SettingsPage>
  );
}
