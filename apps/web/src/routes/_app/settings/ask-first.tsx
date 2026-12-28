import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useCallback } from "react";
import { toast } from "sonner";
import { AskFirstField } from "#/components/agent-roles/ask-first-field.tsx";
import { PageData } from "#/components/page-data.tsx";
import {
  SettingsNote,
  SettingsPage,
} from "#/components/settings/settings-page.tsx";
import { prefetch } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { useCan } from "#/lib/workspace.ts";

// The workspace's "Ask me first" list (askFirstLists.ts): plain lines every
// agent stops and asks a person about before doing. The app holds the step
// until someone says yes; everything else, agents just do (in the default
// "Work, ask before big steps" mode).

const askFirstQuery = convexQuery(api.askFirstLists.get, {});
const PAGE_QUERIES = [askFirstQuery];

export const Route = createFileRoute("/_app/settings/ask-first")({
  head: () => ({ meta: seo({ title: "Ask me first" }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: AskFirstPageRoute,
});

const ReadOnlyList = ({ items }: { items: readonly string[] }) => (
  <ul
    aria-label="Ask me first before"
    className="overflow-hidden rounded-xl border"
  >
    {items.map((item) => (
      <li
        className="border-divider min-h-10 border-t px-3.5 py-2.5 text-sm first:border-t-0"
        key={item}
      >
        {item}
      </li>
    ))}
    {items.length === 0 ? (
      <li className="text-fg-3 px-3.5 py-2.5 text-sm">
        Nothing: agents go ahead without asking.
      </li>
    ) : null}
  </ul>
);

const AskFirstPage = () => {
  const { data: items = [] } = useQuery(askFirstQuery);
  const canEdit = useCan("agent:manage");
  const save = useMutation(api.askFirstLists.set).withOptimisticUpdate(
    (store, { items: next }) => store.setQuery(api.askFirstLists.get, {}, next)
  );
  const onChange = useCallback(
    (next: string[]) => {
      save({ items: next }).catch((error: unknown) => {
        toast.error(
          threadErrorMessage(error, "Couldn't save that. Try again.")
        );
      });
    },
    [save]
  );
  return (
    <SettingsPage
      description="Agents stop and ask you before any of these. Everything else, they just do."
      title="Ask me first"
    >
      {canEdit ? (
        <AskFirstField
          empty="Nothing: agents go ahead without asking."
          hint="Write each one the way you'd say it to a person."
          onChange={onChange}
          value={items}
        />
      ) : (
        <ReadOnlyList items={items} />
      )}
      <SettingsNote className="mt-4">
        When an agent gets to one of these, it tells you what it's about to do
        and waits for your yes. In “Don't ask” mode it doesn't stop.
      </SettingsNote>
      {canEdit ? null : (
        <p className="text-fg-3 mt-2 text-xs">
          Only teammates who manage agents can change this list.
        </p>
      )}
    </SettingsPage>
  );
};

function AskFirstPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <AskFirstPage />
    </PageData>
  );
}
