import { createFileRoute, redirect } from "@tanstack/react-router";
import { ClosingCta } from "#/components/landing/closing-cta.tsx";
import { CostSection } from "#/components/landing/cost-section.tsx";
import { DetailsSection } from "#/components/landing/details-section.tsx";
import { DownloadSection } from "#/components/landing/download-section.tsx";
import { Hero } from "#/components/landing/hero.tsx";
import { HowItWorks } from "#/components/landing/how-it-works.tsx";
import { SignalsSection } from "#/components/landing/signals-section.tsx";
import { TeammatesSection } from "#/components/landing/teammates-section.tsx";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { redirectIfAuthenticated } from "#/lib/auth-guard.ts";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

/** Built into the desktop app (apps/desktop): no landing page there. */
const IS_DESKTOP = import.meta.env.VITE_HANDOFF_DESKTOP === "1";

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
    <DownloadSection />
    <ClosingCta />
  </PublicShell>
);

export const Route = createFileRoute("/")({
  beforeLoad: async (args) => {
    if (!IS_DESKTOP) {
      return;
    }
    await redirectIfAuthenticated(args);
    throw redirect({ to: "/sign-in" });
  },
  head: () => pageHead(PUBLIC_PAGES.home),
  component: LandingPage,
});
