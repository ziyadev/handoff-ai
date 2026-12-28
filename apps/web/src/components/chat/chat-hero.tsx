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

interface HeroMarkProps {
  className?: string;
  /** The mark's slot: it flies from here into the first reply. */
  markRef: RefObject<HTMLSpanElement | null>;
  size?: number;
  /** The composer has text: the mark listens. */
  typing: boolean;
}

/** The Handoff mark, alive: it breathes and glows while the person types. */
export const HeroMark = ({
  className,
  markRef,
  size = MARK_PX,
  typing,
}: HeroMarkProps) => {
  const breathRef = useRef<HTMLSpanElement>(null);
  useListening(breathRef, typing);
  return (
    <span
      className={cn("relative grid place-items-center", className)}
      ref={breathRef}
    >
      <span
        aria-hidden="true"
        className={cn(
          "bg-brand pointer-events-none absolute size-24 rounded-full blur-2xl transition-opacity duration-700",
          typing ? "opacity-[0.16]" : "opacity-[0.07]"
        )}
      />
      <span className="relative" ref={markRef}>
        <LeadAvatar size={size} state={typing ? "thinking" : "idle"} />
      </span>
    </span>
  );
};

/** "Good evening, Sam", read once on the client (no hydration mismatch). */
export const useHomeGreeting = (): string => {
  const { name } = useCurrentUser();
  return useGreeting(name);
};
