import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  ChromeIcon,
  Clock01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useAction } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { SigninCard } from "#/lib/thread-types.ts";

// An agent's browser reached a sign-in (docs/browser.md "Sign-in"). The
// agent waits; its tab is in front in the Browser (the person's own
// Chrome), in the chat's tab group, where the person signs in (2FA too).
// "I'm signed in" lets it go on. The agent never sees or types the password.
// DESIGN.md: a bordered card, no shadow; waiting tints it like an ask.

type Answer = "decline" | "done" | "show";

interface Outcome {
  icon: AppIcon;
  text: string;
  tone: string;
}

const outcomeOf = (signin: SigninCard): Outcome | null => {
  switch (signin.state) {
    case "signed-in":
      return {
        icon: CheckmarkCircle02Icon,
        text: `Signed in to ${signin.site}`,
        tone: "text-green",
      };
    case "declined":
      return {
        icon: Cancel01Icon,
        text: `Not signed in to ${signin.site}`,
        tone: "text-fg-3",
      };
    case "timed-out":
      return {
        icon: Clock01Icon,
        text: `No sign-in to ${signin.site}: it timed out`,
        tone: "text-fg-3",
      };
    case "cancelled":
      return {
        icon: Cancel01Icon,
        text: `Stopped waiting for ${signin.site}`,
        tone: "text-fg-4",
      };
    default:
      return null;
  }
};

interface BrowserSigninCardProps {
  activityId: string;
  /** The waiting agent's name. */
  agent: string;
  signin: SigninCard;
}

export const BrowserSigninCard = ({
  activityId,
  agent,
  signin,
}: BrowserSigninCardProps) => {
  const answerSignin = useAction(api.browser.answerSignin);
  const [busy, setBusy] = useState<Answer | null>(null);
  const answer = useCallback(
    async (choice: Answer) => {
      setBusy(choice);
      try {
        const result = await answerSignin({
          activityId: activityId as Id<"threadActivities">,
          answer: choice,
        });
        if (!result.ok) {
          toast.error(result.message ?? "Couldn't reach the agent.");
        }
      } catch {
        toast.error("Couldn't reach the agent.");
      } finally {
        setBusy(null);
      }
    },
    [activityId, answerSignin]
  );
  const onDone = useCallback(() => answer("done"), [answer]);
  const onDecline = useCallback(() => answer("decline"), [answer]);
  const onShow = useCallback(() => answer("show"), [answer]);
  const outcome = outcomeOf(signin);
  const heading = `Sign in to ${signin.site} so ${agent} can continue`;

  if (outcome) {
    return (
      <section
        aria-label={outcome.text}
        className="bg-card flex min-h-9 items-center gap-2 rounded-xl border px-3 py-1.5 text-sm"
      >
        <Icon
          aria-hidden="true"
          className={cn("size-3.5 shrink-0", outcome.tone)}
          icon={outcome.icon}
        />
        <span aria-live="polite" className="shrink-0 font-medium">
          {outcome.text}
        </span>
        {signin.state === "signed-in" ? (
          <span className="text-fg-3 min-w-0 flex-1 truncate">
            {signin.detected ? "Handoff saw it finish" : "You said so"} ·{" "}
            {agent} went on
          </span>
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-label={heading}
      className="border-brand-line flex flex-col gap-2.5 rounded-xl border bg-[color-mix(in_srgb,var(--brand)_3.5%,transparent)] p-3"
    >
      <header className="flex items-start gap-2">
        <Icon
          aria-hidden="true"
          className="text-fg-3 mt-0.5 size-4 shrink-0"
          icon={ChromeIcon}
        />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">{heading}</h3>
          {signin.reason ? (
            <p className="text-fg-2 text-sm leading-[1.5]">{signin.reason}</p>
          ) : null}
        </div>
      </header>
      <p className="text-fg-3 text-xs leading-[1.5]">
        The tab is open in Chrome, in this chat's tab group. Sign in there, 2FA
        included. {agent} waits and never sees your password.
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button disabled={busy !== null} onClick={onDone} size="sm">
          I'm signed in
        </Button>
        <Button
          disabled={busy !== null}
          onClick={onShow}
          size="sm"
          variant="outline"
        >
          Show the tab
        </Button>
        <Button
          disabled={busy !== null}
          onClick={onDecline}
          size="sm"
          variant="ghost"
        >
          Not now
        </Button>
      </div>
    </section>
  );
};
