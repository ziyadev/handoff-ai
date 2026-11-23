import { createFileRoute } from "@tanstack/react-router";
import { LegalPage, LegalSection } from "#/components/public/legal-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/privacy")({
  head: () => pageHead(PUBLIC_PAGES.privacy),
  component: PrivacyPage,
});

// DRAFT: placeholder copy for the owner to replace with reviewed text.
function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy" updated="Draft">
      <LegalSection title="What we collect">
        <p>
          Placeholder: account details, workspace content such as threads and
          comments, repository access granted through the GitHub App, and usage
          and cost records of agent sessions.
        </p>
      </LegalSection>
      <LegalSection title="How we use it">
        <p>Placeholder: to run the service you ask Handoff AI to provide.</p>
      </LegalSection>
      <LegalSection title="Model providers and other processors">
        <p>
          Placeholder: hosting and database, email delivery, and the model
          providers and harnesses you connect.
        </p>
      </LegalSection>
      <LegalSection title="Retention and deletion">
        <p>Placeholder: you can delete your account from Settings, Profile.</p>
      </LegalSection>
      <LegalSection title="Contact">
        <p>Placeholder: contact details to be added.</p>
      </LegalSection>
    </LegalPage>
  );
}
