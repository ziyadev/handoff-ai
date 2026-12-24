import { Alert02Icon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { Icon } from "#/components/ui/icon.tsx";

interface LegalPageProps {
  children: ReactNode;
  title: string;
  updated: string;
}

export const LegalSection = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <section>
    <h2 className="site-heading mt-14 text-balance">{title}</h2>
    <div className="mt-4 flex flex-col gap-3 text-lg leading-[1.6] text-[var(--site-soft)]">
      {children}
    </div>
  </section>
);

export const LegalPage = ({ title, updated, children }: LegalPageProps) => (
  <PublicShell>
    <article className="site-band site-paper min-h-full">
      <div className="max-nav:px-5 mx-auto max-w-[760px] px-8 pt-20 pb-28 max-sm:pt-12">
        <div
          className="bg-amber-soft flex gap-2.5 rounded-lg px-3 py-2.5 text-sm"
          role="note"
        >
          <Icon
            aria-hidden="true"
            className="text-amber mt-0.5 size-4 shrink-0"
            icon={Alert02Icon}
          />
          <p>
            <strong className="font-semibold">Draft.</strong> This page is a
            placeholder and is not in effect. It will be replaced by reviewed
            terms before Handoff AI is generally available.
          </p>
        </div>
        <h1 className="site-title mt-10 text-balance">{title}</h1>
        <p className="mt-5 text-[var(--site-soft)]">Last updated: {updated}</p>
        {children}
      </div>
    </article>
  </PublicShell>
);
