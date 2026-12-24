import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  LOGO_BALL_PATH,
  LOGO_INK_PATH,
  LOGO_VIEW_BOX,
} from "#/components/brand/logo.tsx";
import { FOOTER_GROUPS } from "#/components/public/site-links.ts";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { WIDE } from "#/components/site/band.tsx";
import { IS_STATIC_SITE } from "#/lib/static-site.ts";

const LINK_CLASS =
  "text-[17px] text-[var(--site-soft)] transition-colors hover:text-[var(--site-text)]";

const AccountLinks = () => {
  const isAuthenticated = useIsAuthenticated();
  return isAuthenticated ? (
    <Link className={LINK_CLASS} to="/dashboard">
      Open dashboard
    </Link>
  ) : (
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

/** The name across the whole page, with the mark in front of it. */
const Signature = () => (
  <div
    aria-hidden="true"
    className="mt-24 flex items-end gap-[1.6vw] text-[min(21.5vw,17.6rem)] leading-[0.72] font-semibold tracking-[-0.07em] max-sm:mt-14"
  >
    <svg
      aria-hidden="true"
      className="h-[0.76em] w-[0.76em] shrink-0"
      viewBox={LOGO_VIEW_BOX}
    >
      <path d={LOGO_INK_PATH} fill="currentColor" />
      <path d={LOGO_BALL_PATH} fill="var(--site-dab)" />
    </svg>
    <span className="pb-[0.02em]">Handoff</span>
  </div>
);

interface PublicFooterProps {
  /** One line only: no router context is assumed. */
  minimal?: boolean;
}

export const PublicFooter = ({ minimal = false }: PublicFooterProps) => (
  <footer className="site-band site-ink overflow-clip">
    <div className={cn(WIDE, minimal ? "py-6" : "pt-20 pb-8 max-sm:pt-14")}>
      {minimal ? null : (
        <>
          <div className="grid grid-cols-4 gap-x-8 gap-y-10 max-sm:grid-cols-2">
            {FOOTER_GROUPS.map(({ links, title }) => (
              <nav
                aria-label={title}
                className="flex flex-col items-start gap-3"
                key={title}
              >
                <p className="text-[17px] font-semibold">{title}</p>
                {links.map(({ label, to }) => (
                  <Link className={LINK_CLASS} key={to} to={to}>
                    {label}
                  </Link>
                ))}
              </nav>
            ))}
            {IS_STATIC_SITE ? null : (
              <nav
                aria-label="Account"
                className="flex flex-col items-start gap-3"
              >
                <p className="text-[17px] font-semibold">Account</p>
                <AccountLinks />
              </nav>
            )}
          </div>
          <Signature />
        </>
      )}
      <p className="mt-12 text-sm text-[var(--site-soft)] first:mt-0">
        © {new Date().getFullYear()} Handoff
      </p>
    </div>
  </footer>
);
