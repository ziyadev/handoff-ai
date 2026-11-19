import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useSuspenseQuery } from "@tanstack/react-query";
import { CatchBoundary } from "@tanstack/react-router";
import { ListTodoIcon, ServerOffIcon, TriangleAlertIcon } from "lucide-react";
import { Suspense } from "react";
import { EmptyState } from "#/components/empty-state.tsx";
import { isConvexConfigured } from "#/lib/convex.ts";

const SKELETON_ROWS = ["a", "b", "c"] as const;

const ThreadsSkeleton = () => (
  <div aria-busy="true" className="flex flex-col">
    {SKELETON_ROWS.map((key) => (
      <div
        className="border-divider flex min-h-10 items-center border-b"
        key={key}
      >
        <div className="bg-surface-3 h-3.5 w-1/3 animate-pulse rounded-[5px]" />
      </div>
    ))}
  </div>
);

const ThreadsList = () => {
  const { data: threads } = useSuspenseQuery(convexQuery(api.threads.list, {}));

  if (threads.length === 0) {
    return (
      <EmptyState
        description="Threads you hand off to agents will show up here. Creating threads isn't built yet."
        icon={ListTodoIcon}
        title="No threads yet"
      />
    );
  }

  return (
    <ul className="flex flex-col">
      {threads.map((thread) => (
        <li
          className="border-divider hover:bg-surface-2 flex min-h-10 items-center gap-2 border-b text-base transition-colors"
          key={thread._id}
        >
          <span className="flex-1 truncate font-[450]">{thread.title}</span>
          <span className="text-fg-3 text-xs">{thread.status}</span>
        </li>
      ))}
    </ul>
  );
};

const BackendNotConfigured = () => (
  <EmptyState
    description={
      <>
        Backend not configured — run <code>bun run dev:backend</code>, then set{" "}
        <code>VITE_CONVEX_URL</code> in <code>apps/web/.env.local</code>.
      </>
    }
    icon={ServerOffIcon}
    title="No threads to show"
  />
);

const ThreadsError = () => (
  <EmptyState
    description="Couldn't reach the Convex backend. Is bun run dev:backend running?"
    icon={TriangleAlertIcon}
    title="Threads failed to load"
    tone="error"
  />
);

const threadsResetKey = () => "threads";

export const ThreadsView = () => {
  if (!isConvexConfigured) {
    return <BackendNotConfigured />;
  }

  return (
    <CatchBoundary errorComponent={ThreadsError} getResetKey={threadsResetKey}>
      <Suspense fallback={<ThreadsSkeleton />}>
        <ThreadsList />
      </Suspense>
    </CatchBoundary>
  );
};
