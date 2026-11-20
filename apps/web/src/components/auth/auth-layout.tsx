import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Logo } from "#/components/brand/logo.tsx";

interface AuthLayoutProps {
  children: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  title: string;
}

/** Centered auth card (DESIGN.md: calm, dense, bordered panel, no shadow). */
export function AuthLayout({
  children,
  description,
  footer,
  title,
}: AuthLayoutProps) {
  return (
    <main className="bg-background flex min-h-dvh flex-col items-center px-4 pt-[12vh] pb-16 max-sm:pt-10">
      <div className="animate-rise-in w-full max-w-[380px]">
        <Link
          aria-label="Handoff AI home"
          className="mx-auto mb-6 flex w-fit items-center rounded-md outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
          to="/"
        >
          <Logo />
        </Link>
        <section className="bg-card rounded-xl border px-6 pt-6 pb-6 max-sm:px-4">
          <h1 className="text-xl font-semibold tracking-[-0.018em]">{title}</h1>
          {description ? (
            <p className="text-fg-2 mt-1 text-sm leading-normal">
              {description}
            </p>
          ) : null}
          <div className="mt-5">{children}</div>
        </section>
        {footer ? (
          <p className="text-fg-2 mt-4 text-center text-sm">{footer}</p>
        ) : null}
      </div>
    </main>
  );
}
