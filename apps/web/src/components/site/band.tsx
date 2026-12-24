import "#/components/site/site.css";
import { cn } from "cn";
import type { ReactNode } from "react";

export type Tone = "paper" | "orange" | "ink";

const TONES: Record<Tone, string> = {
  ink: "site-ink",
  orange: "site-orange",
  paper: "site-paper",
};

export const WIDE = "mx-auto w-full max-w-[1320px] px-8 max-nav:px-5";

interface BandProps {
  children: ReactNode;
  className?: string;
  id?: string;
  /** Id of the heading that names the band. */
  labelledBy?: string;
  tone?: Tone;
}

/** A full-width colour field of the public site; its content keeps one width. */
export const Band = ({
  children,
  className,
  id,
  labelledBy,
  tone = "paper",
}: BandProps) => (
  <section
    aria-labelledby={labelledBy}
    className={cn("site-band scroll-mt-16", TONES[tone])}
    id={id}
  >
    <div className={cn(WIDE, "py-28 max-sm:py-16", className)}>{children}</div>
  </section>
);

interface PageIntroProps {
  children?: ReactNode;
  /** What stands beside the title, usually one large character. */
  figure?: ReactNode;
  lead: ReactNode;
  title: ReactNode;
  tone?: Tone;
}

/** The first screen of every page below the home page. */
export const PageIntro = ({
  children,
  figure,
  lead,
  title,
  tone = "paper",
}: PageIntroProps) => (
  <section className={cn("site-band", TONES[tone])}>
    <div
      className={cn(
        WIDE,
        "nav:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] grid items-center gap-x-12 gap-y-12 pt-20 pb-24 max-sm:pt-12 max-sm:pb-14"
      )}
    >
      <div>
        <h1 className="site-title text-balance">{title}</h1>
        <p className="site-lead mt-7 max-w-[36em] text-pretty text-[var(--site-soft)]">
          {lead}
        </p>
        {children ? <div className="mt-9">{children}</div> : null}
      </div>
      {figure ? (
        <div className="max-nav:order-first max-nav:w-[min(52vw,240px)] nav:justify-self-end w-full max-w-[440px]">
          {figure}
        </div>
      ) : null}
    </div>
  </section>
);
