import { createFileRoute } from "@tanstack/react-router";
import { ClosingCta } from "#/components/landing/closing-cta.tsx";
import { CostSection } from "#/components/landing/cost-section.tsx";
import { DetailsSection } from "#/components/landing/details-section.tsx";
import { Hero } from "#/components/landing/hero.tsx";
import { HowItWorks } from "#/components/landing/how-it-works.tsx";
import { SignalsSection } from "#/components/landing/signals-section.tsx";
import { TeammatesSection } from "#/components/landing/teammates-section.tsx";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

// The public landing page (DESIGN.md 9): the dashboard at rest. Every
// product picture is a static mock built from the app's own components and
// fixture data; nothing here reads Convex or needs a session.

const LandingPage = () => (
  <PublicShell>
    <Hero />
    <HowItWorks />
    <TeammatesSection />
    <CostSection />
    <SignalsSection />
    <DetailsSection />
    <ClosingCta />
  </PublicShell>
);

export const Route = createFileRoute("/")({
  head: () => pageHead(PUBLIC_PAGES.home),
  component: LandingPage,
});
