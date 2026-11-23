import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Logo } from "#/components/brand/logo.tsx";
import { ThemeToggle } from "#/components/theme-toggle.tsx";

interface AuthLayoutProps {
  children: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  title: string;
}

const footerLinkClass =
  "hover:text-foreground rounded-sm outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]";

/**
 * Auth page: logo and theme toggle in a top bar, a bordered card on the app
 * background, legal links below. The page scrolls its own region because
 * `body` is `overflow: hidden`.
 */
export function AuthLayout({
  children,
  description,
  footer,
  title,
}: AuthLayoutProps) {
  return (
    <div
      className="bg-app-bg text-foreground h-dvh overflow-y-auto"
      data-public-scroll
    >
      <div className="flex min-h-full flex-col">
        <header className="shrink-0">
          <div className="max-nav:px-4 mx-auto flex h-14 w-full max-w-[1160px] items-center gap-6 px-6">
            <Link
              aria-label="Handoff AI home"
              className="flex items-center rounded-md outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
              to="/"
            >
              <Logo />
            </Link>
            <div className="ml-auto">
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main className="flex flex-1 flex-col items-center justify-center px-4 pt-4 pb-12">
          <div className="animate-rise-in w-full max-w-[380px]">
            <section className="bg-background rounded-xl border px-6 py-6 max-sm:px-4">
              <h1 className="text-xl font-semibold tracking-[-0.018em]">
                {title}
              </h1>
              {description ? (
                <p className="text-fg-2 mt-1 text-sm leading-normal">
                  {description}
                </p>
              ) : null}
              <div className="mt-5">{children}</div>
            </section>
            {footer ? (
              <p className="text-fg-2 mt-4 text-center text-sm">{footer}</p>
            ) : null}
          </div>
        </main>
        <footer className="text-fg-3 flex shrink-0 justify-center gap-4 py-6 text-xs">
          <Link className={footerLinkClass} to="/privacy">
            Privacy
          </Link>
          <Link className={footerLinkClass} to="/terms">
            Terms
          </Link>
        </footer>
      </div>
    </div>
  );
}
