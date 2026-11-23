import { createFileRoute } from "@tanstack/react-router";
import { LegalPage, LegalSection } from "#/components/public/legal-page.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

export const Route = createFileRoute("/terms")({
  head: () => pageHead(PUBLIC_PAGES.terms),
  component: TermsPage,
});

// DRAFT: placeholder copy for the owner to replace with reviewed text.
function TermsPage() {
  return (
    <LegalPage title="Terms of service" updated="Draft">
      <LegalSection title="Draft notice">
        <p>These terms are a placeholder and are not in effect.</p>
      </LegalSection>
      <LegalSection title="Your account">
        <p>Placeholder: you are responsible for activity under your account.</p>
      </LegalSection>
      <LegalSection title="Your content and code">
        <p>Placeholder: you keep ownership of your content and code.</p>
      </LegalSection>
      <LegalSection title="Agents act on your instructions">
        <p>
          Placeholder: agents work from your instructions, and you review and
          merge their pull requests.
        </p>
      </LegalSection>
      <LegalSection title="Costs you incur with model providers and harnesses">
        <p>
          Placeholder: usage with the model providers and harnesses you connect
          is billed by them.
        </p>
      </LegalSection>
      <LegalSection title="Availability">
        <p>Placeholder: the service is provided as available.</p>
      </LegalSection>
      <LegalSection title="Contact">
        <p>Placeholder: contact details to be added.</p>
      </LegalSection>
    </LegalPage>
  );
}
