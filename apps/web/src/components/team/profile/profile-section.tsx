import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { Collapse } from "#/components/ui/collapse.tsx";
import { Icon } from "#/components/ui/icon.tsx";

// The pieces the agent peek and the profile pages are made of (DESIGN.md
// 5.16 sections): a titled section that shows its content, and a card that
// folds to a one-line summary (the rarely touched settings). Each holds
// fields that save themselves, so neither has a Save button.

export const ProfileSection = ({
  actions,
  children,
  className,
  count,
  hint,
  title,
}: {
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  count?: number;
  /** One quiet line under the title. */
  hint?: ReactNode;
  title: string;
}) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("mt-6 first:mt-0", className)}>
      <div className="mb-1.5 flex min-h-6.5 items-center gap-2">
        <h3 className="text-base font-semibold" id={id}>
          {title}
        </h3>
        {count === undefined ? null : (
          <span className="text-fg-3 text-xs tabular-nums">{count}</span>
        )}
        {actions ? (
          <div className="ml-auto flex items-center gap-1">{actions}</div>
        ) : null}
      </div>
      {hint ? <p className="text-fg-3 -mt-1 mb-2 text-sm">{hint}</p> : null}
      {children}
    </section>
  );
};

/**
 * A setting that folds away: the title and a one-line summary of what is
 * set; open, the controls (which save as they change). `status` sits on the
 * right of the header ("Saved").
 */
export const SettingsCard = ({
  children,
  defaultOpen = false,
  icon,
  status,
  summary,
  title,
}: {
  children: ReactNode;
  defaultOpen?: boolean;
  icon?: ReactNode;
  status?: ReactNode;
  summary: ReactNode;
  title: string;
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const bodyId = useId();
  return (
    <section className="bg-card rounded-xl border" data-open={open}>
      <div className="flex items-center gap-2 pr-3">
        <button
          aria-controls={bodyId}
          aria-expanded={open}
          className="hover:bg-surface-2 flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
          onClick={toggle}
          type="button"
        >
          <Icon
            aria-hidden="true"
            className={cn(
              "text-fg-3 size-3.5 shrink-0 transition-transform duration-200",
              open && "rotate-90"
            )}
            icon={ArrowRight01Icon}
          />
          {icon ? (
            <span className="text-fg-2 shrink-0 [&_svg]:size-4">{icon}</span>
          ) : null}
          <span className="flex min-w-0 flex-col">
            <span className="text-base font-medium">{title}</span>
            <span className="text-fg-3 truncate text-sm">{summary}</span>
          </span>
        </button>
        {status}
      </div>
      <Collapse id={bodyId} open={open}>
        <div className="border-divider border-t px-3.5 pt-3 pb-3.5">
          {children}
        </div>
      </Collapse>
    </section>
  );
};
