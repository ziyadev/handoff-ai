import { cn } from "cn";
import type { ReactNode } from "react";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// Building blocks shared by every landing section: the full-bleed section
// band with its container, the eyebrow + H2 + lead header, and the small
// icon / title / body item used under the mocks.

export const CONTAINER = "mx-auto w-full max-w-[1160px] px-6 max-nav:px-4";

export const EYEBROW =
  "text-2xs text-fg-3 font-semibold uppercase tracking-[0.06em]";

export const H2 =
  "text-[28px] sm:text-[32px] leading-[1.15] font-semibold tracking-[-0.025em] text-balance max-w-[640px]";

interface SectionProps {
  children: ReactNode;
  className?: string;
  id?: string;
  /** Id of the heading that names the section. */
  labelledBy?: string;
}

/** Full-bleed band with the top hairline and the shared container. */
export const Section = ({
  children,
  className,
  id,
  labelledBy,
}: SectionProps) => (
  <section
    aria-labelledby={labelledBy}
    className={cn("border-divider scroll-mt-16 border-t", className)}
    id={id}
  >
    <div className={cn(CONTAINER, "max-nav:py-20 py-24 max-sm:py-16")}>
      {children}
    </div>
  </section>
);

interface SectionHeaderProps {
  className?: string;
  eyebrow: string;
  id: string;
  lead?: ReactNode;
  title: string;
}

export const SectionHeader = ({
  className,
  eyebrow,
  id,
  lead,
  title,
}: SectionHeaderProps) => (
  <header className={cn("flex flex-col items-start", className)}>
    <p className={EYEBROW}>{eyebrow}</p>
    <h2 className={cn(H2, "mt-2")} id={id}>
      {title}
    </h2>
    {lead ? (
      <p className="text-md text-fg-2 mt-3 max-w-[560px] leading-[1.55] text-pretty">
        {lead}
      </p>
    ) : null}
  </header>
);

interface FeatureItemProps {
  children: ReactNode;
  /** Heading level of the title: 2 directly under the H1 (hero), else 3. */
  headingLevel?: 2 | 3;
  icon: AppIcon;
  title: string;
}

/** Icon, bold lead-in and a sentence (caption rows under the mocks). */
export const FeatureItem = ({
  children,
  headingLevel = 3,
  icon,
  title,
}: FeatureItemProps) => {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <li className="flex flex-col">
      <Icon className="text-fg-3 size-4" icon={icon} />
      <Heading className="mt-2 text-base font-semibold">{title}</Heading>
      <p className="text-fg-2 mt-1 text-sm leading-[1.5] text-pretty">
        {children}
      </p>
    </li>
  );
};
