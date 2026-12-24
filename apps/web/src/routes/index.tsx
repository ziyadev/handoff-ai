import { createFileRoute, redirect } from "@tanstack/react-router";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { Closing } from "#/components/site/closing.tsx";
import { Faq } from "#/components/site/faq.tsx";
import { Hero } from "#/components/site/hero.tsx";
import {
  BoardBand,
  CastBand,
  CostBand,
  NightBand,
  YoursBand,
} from "#/components/site/home-bands.tsx";
import { Story } from "#/components/site/story.tsx";
import { redirectIfAuthenticated } from "#/lib/auth-guard.ts";
import { PUBLIC_PAGES, pageHead } from "#/lib/seo.ts";

/** Built into the desktop app (apps/desktop): no landing page there. */
const IS_DESKTOP = import.meta.env.VITE_HANDOFF_DESKTOP === "1";

// The public home page (DESIGN.md 9). Product pictures are static drawings
// built from the app's own components and fixture data; nothing here reads
// Convex or needs a session.

const LandingPage = () => (
  <PublicShell>
    <Hero />
    <Story />
    <BoardBand />
    <CastBand />
    <NightBand />
    <CostBand />
    <YoursBand />
    <Faq />
    <Closing />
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
