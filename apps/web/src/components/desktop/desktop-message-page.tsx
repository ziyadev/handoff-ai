import type { ReactNode } from "react";
import { titleBarProps } from "#/lib/desktop.ts";

interface DesktopMessagePageProps {
  children: ReactNode;
  /** The mono label above the title (DESIGN.md 5.18 full-page states). */
  code: string;
  lead: string;
  title: string;
}

/**
 * The desktop app's whole-window states (not found, something broke): a
 * title bar to drag and a centred message, in the app's own look. The web
 * shows the site's version (components/public/message-page.tsx).
 */
export const DesktopMessagePage = ({
  children,
  code,
  lead,
  title,
}: DesktopMessagePageProps) => (
  <div className="bg-background text-foreground flex h-dvh flex-col">
    <div className="h-(--topbar-h) shrink-0" {...titleBarProps} />
    <main className="flex min-h-0 flex-1 overflow-y-auto px-6">
      <div className="m-auto flex w-full max-w-[420px] flex-col items-start pb-[8vh]">
        <span className="text-fg-3 font-mono text-xs tracking-[0.08em] uppercase">
          {code}
        </span>
        <h1 className="mt-2 text-xl font-semibold tracking-[-0.018em]">
          {title}
        </h1>
        <p className="text-fg-2 mt-1.5 text-base leading-normal text-pretty">
          {lead}
        </p>
        <div className="mt-5 flex w-full flex-wrap gap-2">{children}</div>
      </div>
    </main>
  </div>
);
