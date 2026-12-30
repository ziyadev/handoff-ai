import {
  Archive02Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AppPage } from "#/components/app-page.tsx";
import { AppIconTile } from "#/components/apps/app-icon.tsx";
import { AppActionsMenu } from "#/components/apps/app-lifecycle-menu.tsx";
import { AppTemplateGallery } from "#/components/apps/app-template-gallery.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useArchivedApps } from "#/lib/app-lifecycle.ts";
import type { ArtifactSummary } from "#/lib/artifacts.ts";
import { useApps } from "#/lib/artifacts.ts";
import { choiceParam, searchParams } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import { formatAgoAt } from "#/lib/threads.ts";

// Apps: what agents built for you to use again and again (a members list,
// a sales log, a laptop dashboard). One click from the sidebar, because
// using them is a daily habit. Each card shows the app's icon, name and
// what it's for, and how much is in it. Below them, "Start from a template"
// makes a ready-made app in one click (components/apps/app-template-gallery).

export const Route = createFileRoute("/_app/apps")({
  validateSearch: searchParams({ view: choiceParam(["archived"] as const) }),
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

const AppCard = ({ app, now }: { app: ArtifactSummary; now: number }) => (
  <li className="relative flex min-w-0">
    {/* The whole card is one link: click, Enter or a new tab open the app. */}
    <Link
      className="group/app bg-card hover:border-border-strong flex min-w-0 flex-1 flex-col gap-3 rounded-xl border p-3.5 transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)] focus-visible:shadow-[0_0_0_2px_var(--ring)] focus-visible:outline-none motion-reduce:hover:translate-y-0"
      data-app-card
      params={{ artifactId: app._id }}
      to="/artifacts/$artifactId"
    >
      <div className="flex items-start gap-2.5 pr-6">
        <AppIconTile accent={app.app?.accent} icon={app.app?.icon} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="truncate text-base font-semibold" title={app.title}>
            {app.title}
          </h2>
          {app.app?.description ? (
            <p className="text-fg-2 line-clamp-2 text-sm break-words">
              {app.app.description}
            </p>
          ) : null}
          <p className="text-fg-3 text-xs">{entriesLine(app, now)}</p>
        </div>
      </div>
      <div className="border-divider text-fg-3 mt-auto flex items-center gap-2 border-t pt-2.5 text-xs">
        <span className="min-w-0 flex-1 truncate">
          Made by {app.createdByName}
          {app.thread.chat ? "" : ` for ${app.thread.key}`}
        </span>
        <span
          aria-hidden="true"
          className="text-fg-2 group-hover/app:text-foreground inline-flex items-center gap-0.5 font-medium transition-colors"
        >
          Open
          <Icon className="size-3.5" icon={ArrowRight01Icon} />
        </span>
      </div>
    </Link>
    {/* Beside the link, not in it: a button can't sit inside a link. */}
    <AppActionsMenu app={app} className="absolute top-2.5 right-2.5" />
  </li>
);

const ArchivedCard = ({
  app,
}: {
  app: ArtifactSummary & { archivedAt: number };
}) => (
  <li
    className="bg-card flex min-w-0 items-center gap-2.5 rounded-xl border p-3"
    data-archived-app
  >
    <AppIconTile accent={app.app?.accent} icon={app.app?.icon} size="sm" />
    <div className="flex min-w-0 flex-1 flex-col">
      <Link
        className="truncate text-sm font-medium hover:underline"
        params={{ artifactId: app._id }}
        to="/artifacts/$artifactId"
      >
        {app.title}
      </Link>
      <span className="text-fg-3 text-xs">
        Archived {formatAgoAt(app.archivedAt, Date.now()).toLowerCase()} ·{" "}
        {app.rowCount ?? 0} {app.rowCount === 1 ? "record" : "records"}
      </span>
    </div>
    <AppActionsMenu app={app} archived />
  </li>
);

/** Apps › Archived: apps put away, with Restore and Delete forever. */
const ArchivedApps = () => {
  const { apps, isPending } = useArchivedApps();
  if (isPending) {
    return <Skeleton className="h-14 rounded-xl" />;
  }
  if (apps.length === 0) {
    return (
      <EmptyState
        description="Archive an app from its ⋯ menu to put it away without losing its records. It shows up here."
        icon={Archive02Icon}
        title="Nothing archived"
      />
    );
  }
  return (
    <ul
      className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3"
      data-archived-view
    >
      {apps.map((app) => (
        <ArchivedCard app={app} key={app._id} />
      ))}
    </ul>
  );
};

/** Apps / Archived (n): which list the page shows. */
const ViewSwitch = ({ archived }: { archived: boolean }) => {
  const { apps } = useArchivedApps();
  if (!archived && apps.length === 0) {
    return null;
  }
  return (
    <Button asChild size="sm" variant="secondary">
      <Link
        data-apps-view-switch
        search={archived ? {} : { view: "archived" }}
        to="/apps"
      >
        <Icon icon={archived ? ArrowLeft01Icon : Archive02Icon} />
        {archived ? "All apps" : `Archived (${apps.length})`}
      </Link>
    </Button>
  );
};

function AppsRoute() {
  const { view } = Route.useSearch();
  const archived = view === "archived";
  const { apps, isPending } = useApps();
  const now = Date.now();
  let body = (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
      {apps.map((app) => (
        <AppCard app={app} key={app._id} now={now} />
      ))}
    </ul>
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
        description='Start from a template below, or ask Handoff for one, like "Make me a daily sales log". You fill it in here each day, and your agents read it for you.'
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
  if (archived) {
    return (
      <AppPage
        actions={<ViewSwitch archived />}
        subtitle="Apps you put away. Restore one to use it again, or delete it for good."
        title="Archived apps"
      >
        <ArchivedApps />
      </AppPage>
    );
  }
  return (
    <AppPage
      actions={<ViewSwitch archived={false} />}
      subtitle="Apps your agents built for you. Ask for a change or a new one any time."
      title="Apps"
    >
      <div className="flex flex-col gap-8">
        {body}
        <AppTemplateGallery />
      </div>
    </AppPage>
  );
}
