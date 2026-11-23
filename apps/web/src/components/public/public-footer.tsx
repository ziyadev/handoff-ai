import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Logo } from "#/components/brand/logo.tsx";
import { SECTION_LINKS } from "#/components/public/site-links.ts";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { ThemeToggle } from "#/components/theme-toggle.tsx";
import { SITE_TAGLINE } from "#/lib/seo.ts";

const LINK_CLASS = "text-fg-2 hover:text-foreground text-sm transition-colors";

const GroupTitle = ({ children }: { children: ReactNode }) => (
  <p className="text-2xs text-fg-3 font-semibold tracking-[0.06em] uppercase">
    {children}
  </p>
);

const LinkList = ({ children }: { children: ReactNode }) => (
  <div className="mt-3 flex flex-col gap-2.5">{children}</div>
);

const AccountLinks = () => {
  const isAuthenticated = useIsAuthenticated();
  if (isAuthenticated) {
    return (
      <Link className={LINK_CLASS} to="/dashboard">
        Open dashboard
      </Link>
    );
  }
  return (
    <>
      <Link className={LINK_CLASS} to="/sign-in">
        Sign in
      </Link>
      <Link className={LINK_CLASS} to="/sign-up">
        Create account
      </Link>
    </>
  );
};

const BottomRow = () => (
  <div className="border-divider text-fg-3 flex items-center border-t pt-5 text-xs">
    <p>© {new Date().getFullYear()} Handoff</p>
    <div className="ml-auto">
      <ThemeToggle />
    </div>
  </div>
);

interface PublicFooterProps {
  /** Bottom row only: no router context is assumed. */
  minimal?: boolean;
}

export const PublicFooter = ({ minimal = false }: PublicFooterProps) => {
  if (minimal) {
    return (
      <footer className="border-t">
        <div className="max-nav:px-4 mx-auto w-full max-w-[1160px] px-6 py-5">
          <BottomRow />
        </div>
      </footer>
    );
  }
  return (
    <footer className="border-t">
      <div className="max-nav:px-4 mx-auto w-full max-w-[1160px] px-6 pt-12 pb-6 max-sm:pt-10">
        <div className="nav:grid-cols-[minmax(0,1fr)_auto] grid gap-10">
          <div>
            <Logo />
            <p className="text-fg-3 mt-3 max-w-[280px] text-sm">
              {SITE_TAGLINE}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-x-12 gap-y-8 max-sm:grid-cols-2">
            <div>
              <GroupTitle>Product</GroupTitle>
              <LinkList>
                {SECTION_LINKS.map(({ hash, label }) => (
                  <Link className={LINK_CLASS} hash={hash} key={hash} to="/">
                    {label}
                  </Link>
                ))}
              </LinkList>
            </div>
            <div>
              <GroupTitle>Account</GroupTitle>
              <LinkList>
                <AccountLinks />
              </LinkList>
            </div>
            <div>
              <GroupTitle>Legal</GroupTitle>
              <LinkList>
                <Link className={LINK_CLASS} to="/privacy">
                  Privacy
                </Link>
                <Link className={LINK_CLASS} to="/terms">
                  Terms
                </Link>
              </LinkList>
            </div>
          </div>
        </div>
        <div className="mt-10">
          <BottomRow />
        </div>
      </div>
    </footer>
  );
};
