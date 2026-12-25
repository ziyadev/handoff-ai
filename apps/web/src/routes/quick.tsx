import { createFileRoute, redirect } from "@tanstack/react-router";
import { Suspense, useEffect } from "react";
import { QuickPrompt } from "#/components/quick-prompt/quick-prompt.tsx";
import { RecentThreadsProvider } from "#/components/sidebar/recent-context.tsx";
import { SidebarProvider } from "#/components/ui/sidebar.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { hideQuickPrompt, reportQuickPromptReady } from "#/lib/quick-prompt.ts";

// The desktop quick prompt's window (apps/desktop/src-tauri/src/quick.rs):
// only the palette, floating over a transparent page (desktop.css). Not a
// page of the website.
export const Route = createFileRoute("/quick")({
  beforeLoad: () => {
    if (!IS_DESKTOP) {
      throw redirect({ to: "/" });
    }
  },
  head: () => ({
    meta: [
      { title: "Handoff quick prompt" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: QuickPromptPage,
});

const PANEL =
  "bg-popover shadow-pop relative w-[min(640px,100%)] overflow-hidden rounded-2xl";

/**
 * Tells the shell the page is drawn, so the window never shows half drawn
 * (src-tauri/src/quick.rs waits for this). Inside the palette's Suspense
 * boundary, it commits together with the palette. Not on a frame: the
 * window is hidden, and hidden webviews may not run animation frames.
 */
const ReportReady = ({ signedIn }: { signedIn: boolean }) => {
  useEffect(() => {
    reportQuickPromptReady(signedIn);
  }, [signedIn]);
  return null;
};

/** Esc closes the prompt, whatever has focus. */
const closeOnEscape = (event: KeyboardEvent) => {
  if (event.key === "Escape") {
    event.preventDefault();
    hideQuickPrompt();
  }
};

function QuickPromptPage() {
  const { isAuthenticated } = Route.useRouteContext();
  useEffect(() => {
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, []);
  return (
    <div
      className="flex h-dvh items-start justify-center p-6"
      data-quick-prompt=""
    >
      {/* The transparent rest of the window: a click there closes it. */}
      <button
        aria-label="Close the quick prompt"
        className="fixed inset-0 cursor-default"
        onClick={hideQuickPrompt}
        tabIndex={-1}
        type="button"
      />
      {/* Not signed in: nothing here, and the shell brings up the main
          window (its sign-in) instead of showing this one. */}
      {isAuthenticated ? (
        <RecentThreadsProvider>
          <SidebarProvider className="min-h-0 w-[min(640px,100%)]">
            <div className={PANEL}>
              <Suspense>
                <QuickPrompt />
                <ReportReady signedIn />
              </Suspense>
            </div>
          </SidebarProvider>
        </RecentThreadsProvider>
      ) : (
        <ReportReady signedIn={false} />
      )}
    </div>
  );
}
