import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  CheckmarkCircle02Icon,
  ChromeIcon,
  RefreshIcon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useBrowserStatus } from "#/lib/browser.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// An agent's browser call found the Browser not connected (docs/browser.md):
// nothing was opened anywhere else. The card says so and opens Settings >
// Connections > Browser; it follows the Browser's status live, and once
// it's connected "Try again" tells the agent to go on.
// DESIGN.md: a bordered card, no shadow; waiting tints it like an ask.

/** What "Try again" says to the agents of the thread. */
export const TRY_AGAIN_TEXT = "The Browser is connected now. Please try again.";

/** "the agent" opens a sentence as "The agent"; a name stays as it is. */
const sentenceStart = (words: string): string =>
  `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

interface BrowserConnectCardProps {
  /** The agent whose call it was. */
  agent: string;
  threadId: Id<"threads"> | undefined;
}

export const BrowserConnectCard = ({
  agent,
  threadId,
}: BrowserConnectCardProps) => {
  const { data: status } = useBrowserStatus();
  const send = useMutation(api.threads.sendMessage);
  const [sending, setSending] = useState(false);
  const connected = status?.connected === true;
  const tryAgain = useCallback(async () => {
    if (!threadId) {
      return;
    }
    setSending(true);
    try {
      await send({ threadId, body: TRY_AGAIN_TEXT });
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't send that."));
    } finally {
      setSending(false);
    }
  }, [send, threadId]);
  const heading = connected
    ? "The Browser is connected"
    : `Connect the Browser so ${agent} can open websites`;
  return (
    <section
      aria-label={heading}
      className="border-brand-line flex flex-col gap-2.5 rounded-xl border bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)] p-3"
      data-browser-connect={connected ? "connected" : "not-connected"}
    >
      <header className="flex items-start gap-2">
        <Icon
          aria-hidden="true"
          className={
            connected
              ? "text-green mt-0.5 size-4 shrink-0"
              : "text-fg-3 mt-0.5 size-4 shrink-0"
          }
          icon={connected ? CheckmarkCircle02Icon : ChromeIcon}
        />
        <div className="min-w-0 flex-1">
          <h3 aria-live="polite" className="text-sm font-semibold">
            {heading}
          </h3>
          <p className="text-fg-2 text-sm leading-[1.5]">
            {connected
              ? `${sentenceStart(agent)} stopped when it wasn't. Ask it to try again.`
              : "Agents use your own Chrome through the Handoff extension. It isn't connected, so nothing was opened."}
          </p>
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-1.5">
        {connected ? (
          <Button disabled={sending || !threadId} onClick={tryAgain} size="sm">
            <Icon icon={RefreshIcon} />
            Try again
          </Button>
        ) : (
          <Button asChild size="sm">
            <Link hash="browser" to="/settings/connections">
              <Icon icon={Settings01Icon} />
              Open Settings › Browser
            </Link>
          </Button>
        )}
      </div>
    </section>
  );
};
