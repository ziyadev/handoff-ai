import { createFileRoute, redirect } from "@tanstack/react-router";
import { Suspense, useCallback, useEffect } from "react";
import { QuickPrompt } from "#/components/quick-prompt/quick-prompt.tsx";
import { RecentThreadsProvider } from "#/components/sidebar/recent-context.tsx";
import { Button } from "#/components/ui/button.tsx";
import { SidebarProvider } from "#/components/ui/sidebar.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { dispatchQuickAction, hideQuickPrompt } from "#/lib/quick-prompt.ts";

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

const SignInFirst = () => {
  const openSignIn = useCallback(
    () => dispatchQuickAction({ kind: "navigate", path: "/sign-in" }),
    []
  );
  return (
    <div className={`${PANEL} flex flex-col gap-3 p-5`}>
      <p className="text-md font-semibold">Sign in to Handoff first</p>
      <p className="text-fg-2 text-sm">
        The quick prompt works once you're signed in to the app.
      </p>
      <Button className="self-start" onClick={openSignIn} size="sm">
        Open Handoff
      </Button>
    </div>
  );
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
      {isAuthenticated ? (
        <RecentThreadsProvider>
          <SidebarProvider className="min-h-0 w-[min(640px,100%)]">
            <div className={PANEL}>
              <Suspense>
                <QuickPrompt />
              </Suspense>
            </div>
          </SidebarProvider>
        </RecentThreadsProvider>
      ) : (
        <SignInFirst />
      )}
    </div>
  );
}
