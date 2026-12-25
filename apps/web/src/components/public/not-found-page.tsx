import { Link } from "@tanstack/react-router";
import { DesktopMessagePage } from "#/components/desktop/desktop-message-page.tsx";
import { MessagePage } from "#/components/public/message-page.tsx";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";
import { Button } from "#/components/ui/button.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";

const goBack = () => window.history.back();

const NotFoundActions = () => {
  const isAuthenticated = useIsAuthenticated();
  return (
    <div className="flex flex-wrap gap-2.5">
      <Link className="site-button" to={isAuthenticated ? "/dashboard" : "/"}>
        {isAuthenticated ? "Open dashboard" : "Go to the homepage"}
      </Link>
      <button
        className="site-button"
        data-quiet=""
        onClick={goBack}
        type="button"
      >
        Go back
      </button>
    </div>
  );
};

const DesktopNotFound = () => (
  <DesktopMessagePage
    code="Not found"
    lead="What this link pointed to isn't in Handoff. It may have been deleted or moved."
    title="Nothing here"
  >
    <Button asChild>
      <Link to="/dashboard">Go to Home</Link>
    </Button>
    <Button onClick={goBack} variant="secondary">
      Go back
    </Button>
  </DesktopMessagePage>
);

export const NotFoundPage = () =>
  IS_DESKTOP ? (
    <DesktopNotFound />
  ) : (
    <MessagePage
      character="investigator"
      lead="Investigator looked everywhere. The link may be old, or the page has moved."
      state="question"
      title="Nothing here."
    >
      <NotFoundActions />
    </MessagePage>
  );
