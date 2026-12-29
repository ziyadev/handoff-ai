import type { ErrorComponentProps } from "@tanstack/react-router";
import { useEffect } from "react";
import { DesktopMessagePage } from "#/components/desktop/desktop-message-page.tsx";
import { MessagePage } from "#/components/public/message-page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { reportUiError } from "#/lib/crash-reports.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";

// The whole page failed to load (usually before anything rendered), so there is
// nothing to reset: only a new load brings back the session and its data.
const reload = () => window.location.reload();

const ErrorDetail = ({ error }: { error: unknown }) =>
  import.meta.env.DEV ? (
    <pre className="mt-6 max-w-full overflow-x-auto border border-[var(--site-line)] p-4 font-mono text-sm whitespace-pre-wrap">
      {error instanceof Error ? error.message : String(error)}
    </pre>
  ) : null;

const DesktopErrorPage = ({ error }: { error: unknown }) => {
  // Sent only if crash reports are on (lib/crash-reports.ts).
  useEffect(() => reportUiError(error), [error]);
  return (
    <DesktopMessagePage
      code="Error"
      lead="Something failed while opening this. Your work is safe. Try again, and if it keeps happening, quit and reopen Handoff."
      title="Handoff hit a problem"
    >
      <Button onClick={reload}>Try again</Button>
      <ErrorDetail error={error} />
    </DesktopMessagePage>
  );
};

export const RootErrorPage = ({ error }: ErrorComponentProps) =>
  IS_DESKTOP ? (
    <DesktopErrorPage error={error} />
  ) : (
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
      <ErrorDetail error={error} />
    </MessagePage>
  );
