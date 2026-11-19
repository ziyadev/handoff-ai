import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "#/components/app-shell.tsx";
import { ThreadsView } from "#/components/threads-view.tsx";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <AppShell title="Threads">
      <div className="animate-rise-in max-nav:px-4 max-nav:pt-5 max-nav:pb-24 mx-auto max-w-[1160px] px-6 pt-7 pb-18">
        <div className="mb-5 flex flex-wrap items-start gap-3">
          <div>
            <h1 className="text-2xl leading-[1.2] font-semibold tracking-[-0.022em] text-balance max-sm:text-xl">
              Threads
            </h1>
            <p className="text-fg-2 mt-1 text-base">
              Work handed off to AI agents across harnesses.
            </p>
          </div>
        </div>
        <ThreadsView />
      </div>
    </AppShell>
  );
}
