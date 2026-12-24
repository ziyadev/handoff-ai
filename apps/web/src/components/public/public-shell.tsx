import "#/components/site/site.css";
import type { ReactNode } from "react";
import { PublicFooter } from "#/components/public/public-footer.tsx";
import { PublicHeader } from "#/components/public/public-header.tsx";

interface PublicShellProps {
  children: ReactNode;
  /** Logo-only header (the error page renders outside the Convex provider). */
  minimal?: boolean;
}

/**
 * Chrome for public pages. `body` is `overflow: hidden`, so the shell scrolls
 * itself; `data-public-scroll` is also the hook for overflow checks.
 * `data-ui-scale="site"` keeps the public site on its own denser type and
 * spacing scale (styles.css); the signed-in app reads larger.
 */
export const PublicShell = ({
  children,
  minimal = false,
}: PublicShellProps) => (
  <div
    className="bg-background text-foreground h-dvh overflow-y-auto motion-safe:scroll-smooth"
    data-public-scroll
    data-ui-scale="site"
  >
    <a
      className="bg-surface-2 text-foreground sr-only rounded-md border px-2 text-xs font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:h-6.5 focus:items-center"
      href="#main"
    >
      Skip to content
    </a>
    <div className="flex min-h-full flex-col">
      <PublicHeader minimal={minimal} />
      <main className="flex-1" id="main">
        {children}
      </main>
      <PublicFooter minimal={minimal} />
    </div>
  </div>
);
