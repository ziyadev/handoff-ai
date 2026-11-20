import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";
import { Logo } from "#/components/brand/logo.tsx";
import { HarnessPill } from "#/components/entity-avatars.tsx";
import { LandingPreview } from "#/components/landing-preview.tsx";
import { ThemeToggle } from "#/components/theme-toggle.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { HarnessName } from "#/lib/mock-data.ts";
import { harnessHue } from "#/lib/mock-data.ts";
import { canonicalLink, seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/")({
  head: () => ({ meta: seo(), links: [canonicalLink("/")] }),
  component: LandingPage,
});

const namedHarnesses: HarnessName[] = [
  "Claude Code",
  "Codex",
  "Cursor",
  "Devin",
  "Gemini CLI",
];

const harnesses: { hue: string; name: string }[] = [
  ...namedHarnesses.map((name) => ({ name, hue: harnessHue[name] })),
  { name: "Any MCP agent", hue: harnessHue.Custom },
];

const navLinks = ["Product", "Harnesses", "Pricing", "Docs", "Changelog"];

// DESIGN.md 9: calm marketing hero built from app tokens; no gradients or images.
// The body is overflow:hidden (app shell), so the page scrolls its own region.
function LandingPage() {
  const { isAuthenticated } = Route.useRouteContext();

  return (
    <div className="bg-background text-foreground h-dvh overflow-y-auto">
      <header className="bg-background/80 sticky top-0 z-10 border-b backdrop-blur">
        <div className="max-nav:px-4 mx-auto flex h-14 max-w-[1160px] items-center gap-6 px-6">
          <Link
            aria-label="Handoff AI home"
            className="flex items-center rounded-md outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
            to="/"
          >
            <Logo />
          </Link>
          <nav aria-label="Site" className="max-nav:hidden flex gap-6">
            {navLinks.map((link) => (
              <a
                className="text-fg-2 hover:text-foreground text-sm transition-colors"
                href="#product"
                key={link}
              >
                {link}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <ThemeToggle />
            {isAuthenticated ? (
              <Button asChild>
                <Link to="/dashboard">Open dashboard</Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost">
                  <Link to="/sign-in">Sign in</Link>
                </Button>
                <Button asChild>
                  <Link to="/sign-up">Get started</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="max-nav:px-4 mx-auto flex max-w-[1160px] flex-col items-center gap-5 px-6 pt-24 pb-16 text-center max-sm:pt-14">
          <Badge asChild className="animate-rise-in">
            <a href="#product">
              <span className="bg-green size-1.5 rounded-full" />
              New · Codex and Cursor harnesses
              <ArrowRightIcon className="size-3" />
            </a>
          </Badge>
          <h1 className="animate-rise-in max-w-[820px] text-[44px] leading-[1.05] font-semibold tracking-[-0.03em] text-balance sm:text-[56px]">
            Hand off the work. Keep the thread.
          </h1>
          <p className="animate-rise-in text-fg-2 text-md max-w-[600px] leading-[1.5] text-balance [animation-delay:35ms] sm:text-lg">
            Turn every task into a thread, hand it to Claude Code, Codex or
            Cursor, and review the result in one calm queue. Track runs, cost
            and pull requests across every harness.
          </p>
          <div className="animate-rise-in mt-2 flex flex-col items-center gap-1 [animation-delay:70ms]">
            {isAuthenticated ? (
              <Button asChild size="lg">
                <Link to="/dashboard">
                  Open dashboard
                  <ArrowRightIcon />
                </Link>
              </Button>
            ) : (
              <div className="flex gap-2">
                <Button asChild size="lg">
                  <Link to="/sign-up">
                    Get started
                    <ArrowRightIcon />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="secondary">
                  <Link to="/sign-in">Sign in</Link>
                </Button>
              </div>
            )}
            <p className="text-fg-3 mt-1 text-xs">
              Free for small teams · No credit card
            </p>
          </div>
          <div className="mt-4 flex flex-col items-center gap-2.5">
            <span className="text-2xs text-fg-3 font-semibold tracking-[0.06em] uppercase">
              Works with
            </span>
            <div className="flex flex-wrap justify-center gap-2">
              {harnesses.map((harness) => (
                <HarnessPill
                  hue={harness.hue}
                  key={harness.name}
                  name={harness.name}
                />
              ))}
            </div>
          </div>
        </section>

        <section
          className="max-nav:px-4 mx-auto mt-2 w-full max-w-[1160px] px-6 pb-24"
          id="product"
        >
          <div className="animate-rise-in bg-sunken shadow-pop rounded-2xl border [mask-image:linear-gradient(to_bottom,#000_82%,transparent)] p-1.5 [animation-delay:100ms]">
            <div className="bg-background flex aspect-[16/10] flex-col overflow-hidden rounded-xl border">
              <div className="bg-surface-2 flex h-8 shrink-0 items-center gap-1.5 border-b px-3">
                <span className="bg-border-strong size-2 rounded-full" />
                <span className="bg-border-strong size-2 rounded-full" />
                <span className="bg-border-strong size-2 rounded-full" />
                <span className="bg-background text-2xs text-fg-3 mx-auto flex h-5 items-center rounded-md px-2 font-mono">
                  app.handoff.ai/acme/needs-review
                </span>
              </div>
              <div className="min-h-0 flex-1">
                <LandingPreview />
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
