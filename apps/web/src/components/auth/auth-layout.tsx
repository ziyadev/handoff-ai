import "#/components/site/site.css";
import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { Link } from "@tanstack/react-router";
import type { ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { Logo } from "#/components/brand/logo.tsx";
import { Character } from "#/components/site/character.tsx";
import { ThemeToggle } from "#/components/theme-toggle.tsx";
import { titleBarProps } from "#/lib/desktop.ts";

interface AuthLayoutProps {
  /** Who stands beside the form. */
  character?: MarkId;
  children: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  title: string;
}

const footerLinkClass =
  "hover:text-foreground rounded-sm outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]";

/** What the character does about the form beside it. */
const useFormMood = (form: RefObject<HTMLElement | null>): MarkState => {
  const [mood, setMood] = useState<MarkState>("idle");
  useEffect(() => {
    const box = form.current;
    if (!box) {
      return;
    }
    const listeners = new AbortController();
    const { signal } = listeners;
    box.addEventListener("focusin", () => setMood("thinking"), { signal });
    box.addEventListener("focusout", () => setMood("idle"), { signal });
    box.addEventListener("submit", () => setMood("working"), { signal });
    return () => listeners.abort();
  }, [form]);
  return mood;
};

/**
 * Sign-in pages: the form on paper, and beside it an orange field with one
 * large character. It wakes up while someone fills in the form and works
 * once they send it. The page scrolls its own region because `body` is
 * `overflow: hidden`.
 */
export function AuthLayout({
  character = "handoff",
  children,
  description,
  footer,
  title,
}: AuthLayoutProps) {
  const form = useRef<HTMLDivElement>(null);
  const state = useFormMood(form);
  return (
    <div
      className="bg-background text-foreground h-dvh overflow-y-auto"
      data-public-scroll
    >
      <div className="nav:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] grid min-h-full">
        <div className="flex flex-col px-10 max-sm:px-5">
          <header
            className="flex h-16 shrink-0 items-center"
            {...titleBarProps}
          >
            <Link
              aria-label="Handoff AI home"
              className="flex items-center rounded-md outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
              to="/"
            >
              <Logo size={24} />
            </Link>
            <div className="ml-auto">
              <ThemeToggle />
            </div>
          </header>
          <main className="flex flex-1 flex-col justify-center py-10">
            <div
              className="animate-rise-in mx-auto w-full max-w-[400px]"
              ref={form}
            >
              <h1 className="text-[clamp(2.2rem,4vw,3.1rem)] leading-none font-semibold tracking-[-0.048em] text-balance">
                {title}
              </h1>
              {description ? (
                <p className="text-fg-2 text-md mt-4 leading-[1.5] text-pretty">
                  {description}
                </p>
              ) : null}
              <div className="mt-8">{children}</div>
              {footer ? (
                <p className="text-fg-2 mt-6 text-base">{footer}</p>
              ) : null}
            </div>
          </main>
          <footer className="text-fg-3 flex shrink-0 gap-4 py-6 text-sm">
            <Link className={footerLinkClass} to="/privacy">
              Privacy
            </Link>
            <Link className={footerLinkClass} to="/terms">
              Terms
            </Link>
          </footer>
        </div>
        <div
          aria-hidden="true"
          className="site-band site-orange max-nav:hidden sticky top-0 grid h-dvh place-items-center overflow-clip"
        >
          <div className="w-[min(72%,68vh)]">
            <Character id={character} state={state} />
          </div>
        </div>
      </div>
    </div>
  );
}
