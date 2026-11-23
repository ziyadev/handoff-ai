import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";

/** Hero and closing calls to action: sign up / sign in, or the dashboard. */
export const CtaButtons = ({ className }: { className?: string }) => {
  const isAuthenticated = useIsAuthenticated();
  return (
    <div className={cn("flex flex-wrap justify-center gap-2", className)}>
      {isAuthenticated ? (
        <Button asChild size="lg">
          <Link to="/dashboard">
            Open dashboard
            <Icon icon={ArrowRight02Icon} />
          </Link>
        </Button>
      ) : (
        <>
          <Button asChild size="lg">
            <Link to="/sign-up">
              Get started
              <Icon icon={ArrowRight02Icon} />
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
