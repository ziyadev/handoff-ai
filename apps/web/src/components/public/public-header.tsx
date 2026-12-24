import { Link } from "@tanstack/react-router";
import { Logo } from "#/components/brand/logo.tsx";
import { SECTION_LINKS } from "#/components/public/site-links.ts";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { ThemeToggle } from "#/components/theme-toggle.tsx";
import { Button } from "#/components/ui/button.tsx";

const NAV_LINK_CLASS =
  "text-fg-2 hover:text-foreground text-sm transition-colors";

const HeaderActions = () => {
  const isAuthenticated = useIsAuthenticated();
  return (
    <>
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
    </>
  );
};

interface PublicHeaderProps {
  /** Logo only: the error page renders outside the Convex provider. */
  minimal?: boolean;
}

export const PublicHeader = ({ minimal = false }: PublicHeaderProps) => (
  <header className="bg-background/80 sticky top-0 z-20 border-b backdrop-blur">
    <div className="max-nav:px-4 mx-auto flex h-14 w-full max-w-[1160px] items-center gap-6 px-6">
      <Link aria-label="Handoff AI home" className="flex" to="/">
        <Logo />
      </Link>
      {minimal ? null : (
        <nav aria-label="Site" className="max-nav:hidden flex gap-6">
          {SECTION_LINKS.map(({ hash, label }) => (
            <Link className={NAV_LINK_CLASS} hash={hash} key={hash} to="/">
              {label}
            </Link>
          ))}
        </nav>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        {minimal ? null : <HeaderActions />}
      </div>
    </div>
  </header>
);
