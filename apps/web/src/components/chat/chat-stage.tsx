import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useRouterState } from "@tanstack/react-router";
import { ChatHome } from "#/components/chat/chat-screen.tsx";
import { appHrefBehindSettings, chatStageOf } from "#/lib/chat-stage.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";

/** `?with=role:<slug>` on Home: a new chat talks to that one. */
const withParam = (search: unknown): string | undefined =>
  typeof search === "object" &&
  search !== null &&
  "with" in search &&
  typeof search.with === "string"
    ? search.with
    : undefined;

/**
 * Home's chat, mounted once for every route that shows it (lib/chat-stage.ts):
 * `/dashboard`, `/chat/$chatId` and, in the desktop app, behind the Settings
 * window. It sits in the app layout, beside the route's outlet, so a new
 * chat taking over its URL, or Settings opening and closing over it, keeps
 * the same screen: what is on it (Handoff thinking, the scroll) goes on.
 */
export const ChatStage = () => {
  // The page on screen (its matches), not a navigation still loading: the
  // chat comes and goes with the outlet beside it.
  const pathname = useRouterState({
    select: (state) => state.matches.at(-1)?.pathname ?? "",
  });
  const talkWith = useRouterState({
    select: (state) => withParam(state.matches.at(-1)?.search),
  });
  const stage = chatStageOf(pathname, appHrefBehindSettings(), IS_DESKTOP);
  if (!stage) {
    return null;
  }
  const isNew = stage.chatId === undefined && !stage.behind;
  return (
    // Always this wrapper, so Settings opening over the chat changes an
    // attribute, not the tree.
    <div
      aria-hidden={stage.behind || undefined}
      className="contents"
      inert={stage.behind}
    >
      <ChatHome
        chatId={stage.chatId as Id<"threads"> | undefined}
        talkWith={isNew ? talkWith : undefined}
      />
    </div>
  );
};
