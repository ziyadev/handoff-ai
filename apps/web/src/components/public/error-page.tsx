import type { ErrorComponentProps } from "@tanstack/react-router";
import { MessagePage } from "#/components/public/message-page.tsx";

// The whole page failed to load (usually before anything rendered), so there is
// nothing to reset: only a new load brings back the session and its data.
const reload = () => window.location.reload();

export const RootErrorPage = ({ error }: ErrorComponentProps) => (
  <MessagePage
    character="fixer"
    lead="Handoff couldn't load this page. Your work is safe; try again in a moment."
    minimal
    state="error"
    title="That broke."
  >
    <button className="site-button" onClick={reload} type="button">
      Try again
    </button>
    {import.meta.env.DEV ? (
      <pre className="mt-6 max-w-full overflow-x-auto border border-[var(--site-line)] p-4 font-mono text-sm whitespace-pre-wrap">
        {error instanceof Error ? error.message : String(error)}
      </pre>
    ) : null}
  </MessagePage>
);
