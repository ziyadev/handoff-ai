import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowRightIcon } from "lucide-react";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { Button } from "#/components/ui/button.tsx";

/** Hero and closing calls to action: sign up / sign in, or the dashboard. */
export const CtaButtons = ({ className }: { className?: string }) => {
  const isAuthenticated = useIsAuthenticated();
  return (
    <div className={cn("flex flex-wrap justify-center gap-2", className)}>
      {isAuthenticated ? (
        <Button asChild size="lg">
          <Link to="/dashboard">
            Open dashboard
            <ArrowRightIcon />
          </Link>
        </Button>
      ) : (
        <>
          <Button asChild size="lg">
            <Link to="/sign-up">
              Get started
              <ArrowRightIcon />
            </Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link to="/sign-in">Sign in</Link>
          </Button>
        </>
      )}
    </div>
  );
};
