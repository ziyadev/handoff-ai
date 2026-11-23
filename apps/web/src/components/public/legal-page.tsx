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
    <h2 className="text-md mt-10 font-semibold">{title}</h2>
    <div className="text-fg-2 mt-3 flex flex-col gap-3 text-base leading-[1.6]">
      {children}
    </div>
  </section>
);

export const LegalPage = ({ title, updated, children }: LegalPageProps) => (
  <PublicShell>
    <article className="max-nav:px-4 mx-auto max-w-[680px] px-6 pt-16 pb-24 max-sm:pt-10">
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
      <h1 className="mt-8 text-2xl font-semibold tracking-[-0.022em]">
        {title}
      </h1>
      <p className="text-fg-3 mt-1 text-sm">Last updated: {updated}</p>
      {children}
    </article>
  </PublicShell>
);
