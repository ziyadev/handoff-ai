import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { LeadLogo } from "#/components/orchestrator/lead-logo.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { greetingFor } from "#/lib/chats.ts";
import { useLiveSessions, useNeedsYou } from "#/lib/home-cards.ts";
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

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** One quiet line under the question: what runs and what waits, live. */
const StatusLine = () => {
  const sessions = useLiveSessions();
  const needsYou = useNeedsYou();
  if (sessions.isPending || needsYou.isPending) {
    return <span className="h-6.5" />;
  }
  const waiting = needsYou.items.length;
  const { running } = sessions;
  if (running === 0 && waiting === 0) {
    return (
      <p className="text-fg-3 animate-in fade-in-0 flex h-6.5 items-center gap-1.5 text-sm">
        <span className="bg-green size-1.5 rounded-full" />
        All quiet. Your agents are ready when you are.
      </p>
    );
  }
  return (
    <p className="animate-in fade-in-0 flex h-6.5 items-center gap-1 text-sm">
      {running > 0 ? (
        <Link
          className="text-fg-2 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring rounded-pill flex items-center gap-1.5 px-2 py-0.5 transition-colors outline-none focus-visible:ring-2"
          to="/sessions"
        >
          <span className="bg-st-progress live-dot size-1.5 rounded-full" />
          {plural(running, "agent working", "agents working")}
        </Link>
      ) : null}
      {waiting > 0 ? (
        <Link
          className="text-fg-2 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring rounded-pill flex items-center gap-1.5 px-2 py-0.5 transition-colors outline-none focus-visible:ring-2"
          to="/inbox"
        >
          <span className="bg-brand size-1.5 rounded-full" />
          {plural(waiting, "thing needs you", "things need you")}
        </Link>
      ) : null}
    </p>
  );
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
  /** The mark's glow: it fades as the mark flies into the first reply. */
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
        // A short window drops the mark's room first, then the mark (the
        // question, the composer and the ideas must fit); a big screen gets
        // a larger question.
        "animate-rise-in flex flex-col items-center pb-7 text-center [@media(max-height:700px)]:pb-5",
        className
      )}
    >
      <span
        className="relative mb-5 grid place-items-center [@media(max-height:600px)]:hidden [@media(max-height:700px)]:mb-3"
        ref={breathRef}
      >
        <span
          aria-hidden="true"
          className={cn(
            "bg-brand pointer-events-none absolute size-24 rounded-full blur-2xl transition-opacity duration-700",
            typing ? "opacity-[0.16]" : "opacity-[0.07]"
          )}
          ref={markRef}
        />
        <LeadLogo flies size={MARK_PX} state={typing ? "thinking" : "idle"} />
      </span>
      <div ref={greetingRef}>
        <p className="text-fg-3 h-6 text-base">{greeting}</p>
        <h1 className="text-[34px] leading-[1.15] font-semibold tracking-[-0.028em] text-balance max-sm:text-2xl [@media(max-height:700px)]:text-[28px] [@media(min-width:1600px)_and_(min-height:960px)]:text-[40px]">
          What are we working on?
        </h1>
      </div>
      <div className="mt-2.5 flex justify-center">
        <StatusLine />
      </div>
    </div>
  );
};
