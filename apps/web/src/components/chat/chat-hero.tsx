import { cn } from "cn";
import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { greetingFor } from "#/lib/chats.ts";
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
        "animate-rise-in flex flex-col items-center pb-6 text-center",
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
