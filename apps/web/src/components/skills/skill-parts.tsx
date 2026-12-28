import { Download04Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { CatalogSkill } from "#/lib/skills.ts";
import { formatInstalls, isCustomSkill } from "#/lib/skills.ts";

// Skill cards for the marketplace (DESIGN.md 5.6 project card recipe).

/** `1.3M installs` with the download glyph, tabular. */
export const InstallCount = ({
  count,
  className,
}: {
  className?: string;
  count: number;
}) => (
  <span
    className={cn(
      "text-fg-3 inline-flex items-center gap-1 text-xs tabular-nums",
      className
    )}
  >
    <Icon className="size-3" icon={Download04Icon} />
    {formatInstalls(count)}
    <span className="sr-only">installs</span>
  </span>
);

/** The skill's initial on a quiet tile (skills have no logos). */
export const SkillTile = ({
  name,
  size = 32,
}: {
  name: string;
  size?: number;
}) => (
  <span
    aria-hidden="true"
    className="bg-surface-2 text-fg-2 grid shrink-0 place-items-center rounded-lg border font-mono font-semibold uppercase"
    style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
  >
    {name.replace(/[^a-z0-9]/giu, "").charAt(0) || "S"}
  </span>
);

const CardDescription = ({ text }: { text: string | undefined }) => {
  if (text === undefined) {
    return (
      <span
        aria-hidden="true"
        className="flex min-h-[38px] flex-col gap-1.5 pt-0.5"
      >
        <Skeleton className="rounded-pill h-2.5 w-full" />
        <Skeleton className="rounded-pill h-2.5 w-3/5" />
      </span>
    );
  }
  return (
    <span className="text-fg-2 line-clamp-2 min-h-[38px] text-sm leading-[1.4]">
      {text}
    </span>
  );
};

interface SkillCardProps {
  /** A button in the footer (the one-click "Add" when adding to an agent). */
  action?: ReactNode;
  /** From SKILL.md; undefined while it loads. */
  description: string | undefined;
  /** Roles/orchestrators that have it (0 = not installed). */
  installedOn: number;
  onOpen: (skill: CatalogSkill) => void;
  skill: CatalogSkill;
}

/** Where a skill comes from, in words: written here, or the community. */
export const skillOrigin = (skillId: string): string =>
  isCustomSkill(skillId) ? "Written in this workspace" : "Community skill";

export const SkillCard = ({
  action,
  skill,
  description,
  installedOn,
  onOpen,
}: SkillCardProps) => {
  const open = useCallback(() => onOpen(skill), [onOpen, skill]);
  return (
    <div className="bg-card hover:border-border-strong relative flex min-w-0 flex-col gap-2.5 rounded-xl border p-3.5 transition-[border-color,box-shadow,translate] duration-150 hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)] has-[button:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)] motion-reduce:hover:translate-y-0">
      <button
        className="flex min-w-0 items-start gap-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-xl"
        onClick={open}
        type="button"
      >
        <SkillTile name={skill.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-medium">
            {skill.name}
          </span>
          <span className="text-fg-3 block truncate text-xs">
            {skillOrigin(skill.id)}
          </span>
        </span>
      </button>
      <CardDescription text={description} />
      <span className="border-divider flex min-h-7 items-center gap-2.5 border-t pt-2.5">
        {isCustomSkill(skill.id) ? null : (
          <InstallCount count={skill.installs} />
        )}
        {installedOn > 0 ? (
          <span className="text-green inline-flex items-center gap-1 text-xs font-medium">
            <Icon className="size-3" icon={Tick02Icon} />
            {installedOn === 1 ? "On 1 agent" : `On ${installedOn} agents`}
          </span>
        ) : null}
        {action ? (
          <span className="relative z-10 ml-auto">{action}</span>
        ) : null}
      </span>
    </div>
  );
};

const SKELETON_KEYS = ["a", "b", "c", "d", "e", "f", "g", "h", "i"] as const;

export const SkillGridSkeleton = () => (
  <div
    aria-busy="true"
    className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3"
  >
    <span className="sr-only">Loading skills</span>
    {SKELETON_KEYS.map((key) => (
      <div className="flex flex-col gap-2.5 rounded-xl border p-3.5" key={key}>
        <div className="flex items-center gap-2.5">
          <Skeleton className="size-8 rounded-lg" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="rounded-pill h-3.5 w-2/3" />
            <Skeleton className="rounded-pill h-3 w-1/2" />
          </div>
        </div>
        <Skeleton className="rounded-pill h-2.5 w-full" />
        <Skeleton className="rounded-pill h-2.5 w-3/5" />
        <Skeleton className="rounded-pill h-3 w-16" />
      </div>
    ))}
  </div>
);
