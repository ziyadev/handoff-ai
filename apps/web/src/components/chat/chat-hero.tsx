import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { CHAT_SUGGESTIONS, chatLabel, greetingFor } from "#/lib/chats.ts";
import { chatListQuery } from "#/lib/chats-api.ts";
import { prefersReducedMotion } from "#/lib/reduced-motion.ts";

const MARK_PX = 64;
const LISTEN_MS = 1800;

/**
 * While the person types, the mark leans in: a slow breath, and its glow
 * warms. Stops (easing back) the moment the text is cleared.
 */
const useListening = (
  ref: RefObject<HTMLElement | null>,
  listening: boolean
) => {
  useEffect(() => {
    const node = ref.current;
    if (!(node && listening) || prefersReducedMotion()) {
      return;
    }
    const breath = node.animate(
      [
        { transform: "translateY(0) scale(1)" },
        { transform: "translateY(-3px) scale(1.045)" },
        { transform: "translateY(0) scale(1)" },
      ],
      {
        duration: LISTEN_MS,
        easing: "ease-in-out",
        iterations: Number.POSITIVE_INFINITY,
      }
    );
    return () => breath.cancel();
  }, [listening, ref]);
};

/** "Good evening, Sam", read once on the client (no hydration mismatch). */
const useGreeting = (name: string) => {
  const [greeting, setGreeting] = useState("");
  useEffect(() => {
    setGreeting(greetingFor(new Date().getHours(), name));
  }, [name]);
  return greeting;
};

interface ChatHeroProps {
  className?: string;
  greetingRef: RefObject<HTMLDivElement | null>;
  /** The mark's slot: it flies from here into the first reply. */
  markRef: RefObject<HTMLSpanElement | null>;
  /** The composer has text: the mark listens. */
  typing: boolean;
}

/** The empty chat's greeting: the Handoff mark, alive, and one question. */
export const ChatHero = ({
  className,
  greetingRef,
  markRef,
  typing,
}: ChatHeroProps) => {
  const { name } = useCurrentUser();
  const greeting = useGreeting(name);
  const breathRef = useRef<HTMLSpanElement>(null);
  useListening(breathRef, typing);
  return (
    <div
      className={cn(
        "animate-rise-in flex flex-col items-center pb-7 text-center",
        className
      )}
    >
      <span className="relative mb-5 grid place-items-center" ref={breathRef}>
        <span
          aria-hidden="true"
          className={cn(
            "bg-brand pointer-events-none absolute size-24 rounded-full blur-2xl transition-opacity duration-700",
            typing ? "opacity-[0.16]" : "opacity-[0.07]"
          )}
        />
        <span className="relative" ref={markRef}>
          <LeadAvatar size={MARK_PX} state={typing ? "thinking" : "idle"} />
        </span>
      </span>
      <div ref={greetingRef}>
        <p className="text-fg-3 h-6 text-base">{greeting}</p>
        <h1 className="text-[34px] leading-[1.15] font-semibold tracking-[-0.028em] text-balance max-sm:text-2xl">
          What are we working on?
        </h1>
      </div>
    </div>
  );
};

/** Starters under the empty composer, and the way back to the last chat. */
export const ChatStarters = ({
  className,
  onPick,
}: {
  className?: string;
  onPick: (text: string) => void;
}) => {
  const { data: chats } = useQuery(chatListQuery);
  const latest = chats?.[0];
  const pick = useCallback((text: string) => () => onPick(text), [onPick]);
  return (
    <div
      className={cn(
        "animate-rise-in flex flex-col items-center gap-4 pt-4 [animation-delay:80ms]",
        className
      )}
    >
      <ul
        aria-label="Ideas to start with"
        className="flex flex-wrap justify-center gap-2"
      >
        {CHAT_SUGGESTIONS.map((suggestion) => (
          <li key={suggestion.label}>
            <button
              className="border-border text-fg-2 hover:border-border-strong hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring rounded-pill h-7.5 border px-3 text-sm transition-colors outline-none focus-visible:ring-2"
              onClick={pick(suggestion.text)}
              type="button"
            >
              {suggestion.label}
            </button>
          </li>
        ))}
      </ul>
      {latest ? (
        <Link
          className="text-fg-3 hover:text-foreground focus-visible:ring-ring group flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-sm transition-colors outline-none focus-visible:ring-2"
          params={{ chatId: latest._id }}
          to="/chat/$chatId"
        >
          <span className="shrink-0">Continue</span>
          <span className="text-fg-2 group-hover:text-foreground min-w-0 truncate font-medium">
            {chatLabel(latest.title)}
          </span>
          <Icon
            className="size-3.5 shrink-0 transition-transform duration-140 group-hover:translate-x-0.5"
            icon={ArrowRight01Icon}
          />
        </Link>
      ) : null}
    </div>
  );
};
