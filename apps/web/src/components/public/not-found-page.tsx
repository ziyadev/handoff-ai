import { Link } from "@tanstack/react-router";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { Button } from "#/components/ui/button.tsx";

const goBack = () => window.history.back();

const NotFoundActions = () => {
  const isAuthenticated = useIsAuthenticated();
  return (
    <div className="mt-2 flex gap-2">
      <Button asChild>
        <Link to={isAuthenticated ? "/dashboard" : "/"}>
          {isAuthenticated ? "Open dashboard" : "Go to the homepage"}
        </Link>
      </Button>
      <Button onClick={goBack} variant="secondary">
        Go back
      </Button>
    </div>
  );
};

export const NotFoundPage = () => (
  <PublicShell>
    <div className="mx-auto flex max-w-[420px] flex-col items-center gap-3 px-6 pt-28 pb-32 text-center max-sm:pt-16">
      <p className="text-fg-3 font-mono text-xs tracking-[0.08em]">404</p>
      <h1 className="text-xl font-semibold tracking-[-0.018em]">
        This page doesn't exist
      </h1>
      <p className="text-fg-2 text-base">
        The link may be old, or the page was moved. Check the address, or go
        back to somewhere you know.
      </p>
      <NotFoundActions />
    </div>
  </PublicShell>
);
