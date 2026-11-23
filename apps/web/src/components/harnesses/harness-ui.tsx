import {
  ClipboardPasteIcon,
  ComputerPhoneSyncIcon,
  Key01Icon,
  Login01Icon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { formatDateValue } from "#/lib/format-date.ts";
import type { AuthMethodKind } from "#/lib/harness-types.ts";

/** DESIGN.md 3.6 spinner: 14px ring, 2px border, one transparent side. */
export const Spinner = ({ className }: { className?: string }) => (
  <span
    aria-hidden="true"
    className={cn(
      "inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent [animation-duration:700ms]",
      className
    )}
  />
);

/** Detail-sheet section (DESIGN.md 5.16): 26px top margin, h3 + count. */
export const SheetSection = ({
  title,
  meta,
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
  meta?: ReactNode;
  title: string;
}) => (
  <section className={cn("mt-[26px]", className)}>
    <div className="mb-2 flex items-center gap-2">
      <h3 className="text-base font-semibold">{title}</h3>
      {meta ? <span className="text-fg-3 text-xs">{meta}</span> : null}
    </div>
    {children}
  </section>
);

const methodIcon: Record<Exclude<AuthMethodKind, "github">, AppIcon> = {
  "claude-paste": ClipboardPasteIcon,
  token: Key01Icon,
  "device-code": ComputerPhoneSyncIcon,
  oauth: Login01Icon,
  "api-key": Key01Icon,
  cli: TerminalIcon,
};

export const AuthMethodIcon = ({
  kind,
  className,
}: {
  className?: string;
  kind: AuthMethodKind;
}) => {
  if (kind === "github") {
    return <IntegrationIcon className={className} name="github" size={14} />;
  }
  return <Icon className={cn("size-3.5", className)} icon={methodIcon[kind]} />;
};

export const formatDate = (epoch: number) =>
  formatDateValue(epoch, { withYear: true });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const formatRelative = (epoch: number, now = Date.now()) => {
  const delta = Math.max(now - epoch, 0);
  if (delta < MINUTE) {
    return "just now";
  }
  if (delta < HOUR) {
    return `${Math.floor(delta / MINUTE)}m ago`;
  }
  if (delta < DAY) {
    return `${Math.floor(delta / HOUR)}h ago`;
  }
  return `${Math.floor(delta / DAY)}d ago`;
};

const SECONDS_PER_MINUTE = 60;
const PAD = 2;

export const formatCountdown = (ms: number) => {
  const total = Math.max(Math.ceil(ms / 1000), 0);
  const minutes = Math.floor(total / SECONDS_PER_MINUTE);
  const seconds = String(total % SECONDS_PER_MINUTE).padStart(PAD, "0");
  return `${minutes}:${seconds}`;
};
