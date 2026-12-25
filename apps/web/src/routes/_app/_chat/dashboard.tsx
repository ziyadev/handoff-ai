import { createFileRoute, redirect } from "@tanstack/react-router";
import { chatListQuery } from "#/lib/chats-api.ts";
import { prefetchOnClient } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";

/** Older links that opened the task composer on Home; `with` starts a chat with an agent. */
interface ComposeSearch {
  compose?: 1;
  orchestrator?: string;
  role?: string;
  /** `role:<slug>` or `orchestrator:<slug>` (an agent's Chat button). */
  with?: string;
}

const WITH = /^(?:orchestrator|role):[a-z0-9][a-z0-9-]{0,63}$/u;

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/u;

const slugParam = (value: unknown): string | undefined =>
  typeof value === "string" && SLUG.test(value) ? value : undefined;

// Home: a new chat with Handoff (components/chat/chat-screen.tsx, rendered by
// the `_chat` layout). Links that opened the task composer here
// (`?compose=1&orchestrator=…&role=…`, the `C` shortcut) go to New task.
export const Route = createFileRoute("/_app/_chat/dashboard")({
  validateSearch: (search: Record<string, unknown>): ComposeSearch => {
    if (!(search.compose === 1 || search.compose === "1")) {
      return typeof search.with === "string" && WITH.test(search.with)
        ? { with: search.with }
        : {};
    }
    const orchestrator = slugParam(search.orchestrator);
    const role = slugParam(search.role);
    return {
      compose: 1,
      ...(orchestrator ? { orchestrator } : {}),
      ...(role ? { role } : {}),
    };
  },
  beforeLoad: ({ search }) => {
    if (search.compose === 1) {
      throw redirect({ to: "/threads/new", search, replace: true });
    }
  },
  loader: ({ context: { queryClient } }) =>
    prefetchOnClient(queryClient, chatListQuery),
  head: () => ({ meta: seo({ title: "Home" }) }),
});
