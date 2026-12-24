import { Link } from "@tanstack/react-router";
import { MessagePage } from "#/components/public/message-page.tsx";
import { useIsAuthenticated } from "#/components/public/use-is-authenticated.ts";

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

export const NotFoundPage = () => (
  <MessagePage
    character="investigator"
    lead="Investigator looked everywhere. The link may be old, or the page has moved."
    state="question"
    title="Nothing here."
  >
    <NotFoundActions />
  </MessagePage>
);
