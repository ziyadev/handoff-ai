import { Task01Icon } from "@hugeicons/core-free-icons";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback } from "react";
import { AppPage } from "#/components/app-page.tsx";
import { useArtifactPanel } from "#/components/artifacts/artifact-panel-context.tsx";
import { ArtifactKindIcon } from "#/components/artifacts/kind-icon.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { ArtifactSummary } from "#/lib/artifacts.ts";
import { useApps } from "#/lib/artifacts.ts";
import { seo } from "#/lib/seo.ts";
import { formatAgoAt } from "#/lib/threads.ts";

// Apps: the forms agents made for you to fill in again and again ("Daily
// sales", "Stock count"). One click from the sidebar, because using them is
// a daily habit, not something you go looking for in a task. Each card says
// how much is in it and opens the form beside the page.

export const Route = createFileRoute("/_app/apps")({
  head: () => ({ meta: seo({ title: "Apps" }) }),
  component: AppsRoute,
});

const entriesLine = (app: ArtifactSummary, now: number): string => {
  const count = app.rowCount ?? 0;
  if (count === 0) {
    return "Nothing added yet";
  }
  const last = app.lastRowAt
    ? ` · last ${formatAgoAt(app.lastRowAt, now).toLowerCase()}`
    : "";
  return `${count} ${count === 1 ? "entry" : "entries"}${last}`;
};

const AppCard = ({ app, now }: { app: ArtifactSummary; now: number }) => {
  const panel = useArtifactPanel();
  const onOpen = useCallback(
    () => panel?.open({ artifactId: app._id }),
    [app._id, panel]
  );
  return (
    <article className="bg-card hover:border-border-strong flex flex-col gap-3 rounded-xl border p-3.5 transition-colors">
      <div className="flex items-start gap-2.5">
        <span className="bg-surface-2 text-fg-2 grid size-9 shrink-0 place-items-center rounded-md">
          <ArtifactKindIcon className="size-4" kind="form" />
        </span>
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate text-base font-semibold">{app.title}</h2>
          <p className="text-fg-2 text-sm">{entriesLine(app, now)}</p>
        </div>
      </div>
      <div className="border-divider text-fg-3 flex items-center gap-2 border-t pt-2.5 text-xs">
        <span className="min-w-0 flex-1 truncate">
          Made by {app.createdByName}
          {app.thread.chat ? "" : ` for ${app.thread.key}`}
        </span>
        <Button data-open-app onClick={onOpen} size="sm">
          Add entry
        </Button>
      </div>
    </article>
  );
};

function AppsRoute() {
  const { apps, isPending } = useApps();
  const now = Date.now();
  let body = (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
      {apps.map((app) => (
        <AppCard app={app} key={app._id} now={now} />
      ))}
    </div>
  );
  if (isPending) {
    body = (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        <Skeleton className="h-[118px] rounded-xl" />
        <Skeleton className="h-[118px] rounded-xl" />
      </div>
    );
  } else if (apps.length === 0) {
    body = (
      <EmptyState
        description='Ask Handoff for one, like "Make me a daily sales log" or "Help me track stock". You fill it in here each day, and your agents read it for you.'
        icon={Task01Icon}
        title="No apps yet"
      >
        <Button asChild size="sm">
          <Link search={{ compose: 1 }} to="/dashboard">
            Ask Handoff
          </Link>
        </Button>
      </EmptyState>
    );
  }
  return (
    <AppPage
      subtitle="Simple forms your agents made for you to fill in. They read what you add."
      title="Apps"
    >
      {body}
    </AppPage>
  );
}
