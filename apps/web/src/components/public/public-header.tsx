import { Cancel01Icon, Menu01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback, useEffect, useState } from "react";
import { Logo } from "#/components/brand/logo.tsx";
import { HEADER_LINKS } from "#/components/public/site-links.ts";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { WIDE } from "#/components/site/band.tsx";
import { ThemeToggle } from "#/components/theme-toggle.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_STATIC_SITE } from "#/lib/static-site.ts";

const SMALL_BUTTON = "site-button !min-h-9 !px-4 !text-[15px]";
const TEXT_LINK =
  "text-[15px] text-[var(--site-soft)] transition-colors hover:text-[var(--site-text)]";

const AccountActions = () => {
  const isAuthenticated = useIsAuthenticated();
  if (isAuthenticated) {
    return (
      <Link className={SMALL_BUTTON} to="/dashboard">
        Open dashboard
      </Link>
    );
  }
  if (IS_STATIC_SITE) {
    return (
      <Link className={SMALL_BUTTON} to="/download">
        Get started
      </Link>
    );
  }
  return (
    <>
      <Link className={cn(TEXT_LINK, "px-3 max-sm:hidden")} to="/sign-in">
        Sign in
      </Link>
      <Link className={SMALL_BUTTON} to="/sign-up">
        Get started
      </Link>
    </>
  );
};

const MenuPanel = ({ onClose }: { onClose: () => void }) => (
  <nav
    aria-label="Site"
    className="site-band site-paper nav:hidden absolute inset-x-0 top-full h-[calc(100dvh-3.5rem)] overflow-y-auto px-5 pt-6 pb-10"
    id="site-menu"
  >
    {HEADER_LINKS.map(({ label, to }) => (
      <Link
        className="site-title block border-b border-[var(--site-line)] py-4 !text-4xl text-balance"
        key={to}
        onClick={onClose}
        to={to}
      >
        {label}
      </Link>
    ))}
    {IS_STATIC_SITE ? null : (
      <Link
        className="site-title block py-4 !text-4xl text-balance"
        onClick={onClose}
        to="/sign-in"
      >
        Sign in
      </Link>
    )}
  </nav>
);

interface PublicHeaderProps {
  /** Logo only: the error page renders outside the Convex provider. */
  minimal?: boolean;
}

export const PublicHeader = ({ minimal = false }: PublicHeaderProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const toggle = useCallback(() => setIsOpen((open) => !open), []);
  const close = useCallback(() => setIsOpen(false), []);
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isOpen]);
  return (
    <header className="site-band site-paper sticky top-0 z-20">
      <div className={cn(WIDE, "flex h-14 items-center gap-8")}>
        <Link
          aria-label="Handoff AI home"
          className="flex text-[var(--site-text)]"
          onClick={close}
          to="/"
        >
          <Logo className="text-inherit" size={24} />
        </Link>
        {minimal ? null : (
          <>
            <nav aria-label="Site" className="max-nav:hidden flex gap-6">
              {HEADER_LINKS.map(({ label, to }) => (
                <Link
                  activeProps={{ className: "!text-[var(--site-text)]" }}
                  className={TEXT_LINK}
                  key={to}
                  to={to}
                >
                  {label}
                </Link>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-1.5">
              <ThemeToggle />
              <AccountActions />
              <button
                aria-controls="site-menu"
                aria-expanded={isOpen}
                aria-label={isOpen ? "Close menu" : "Open menu"}
                className="nav:hidden -mr-2 grid size-11 place-items-center"
                onClick={toggle}
                type="button"
              >
                <Icon
                  className="size-6"
                  icon={isOpen ? Cancel01Icon : Menu01Icon}
                />
              </button>
            </div>
          </>
        )}
      </div>
      {isOpen ? <MenuPanel onClose={close} /> : null}
    </header>
  );
};
