import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { FormEvent, ReactNode } from "react";
import { useCallback } from "react";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";

// Building blocks for the settings pages (DESIGN.md 10.1 / 10.3). The desktop
// app draws them as a native Preferences window (DESIGN.md 10.5): each
// section is a captioned, bordered group of rows instead of a ruled heading.

interface SettingsPageProps {
  /** Optional row of buttons under the lead (e.g. "Invite member"). */
  actions?: ReactNode;
  children: ReactNode;
  /** One-line lead under the title. */
  description: ReactNode;
  title: string;
  /** Card-grid pages (harnesses, repositories) need more than the 720px column. */
  wide?: boolean;
}

/** `.set-in`: page header (h1 + lead) followed by sections. */
export const SettingsPage = ({
  title,
  description,
  actions,
  children,
  wide = false,
}: SettingsPageProps) => (
  <div
    className={cn(
      "max-nav:px-4 max-nav:pt-5 max-nav:pb-24 px-10 pt-8 pb-20",
      // A Preferences window switches panes in place; the web page rises in.
      IS_DESKTOP ? null : "animate-rise-in",
      wide ? "max-w-[1080px]" : "max-w-[780px]"
    )}
  >
    <h1 className="mb-1 text-xl font-semibold tracking-[-0.015em]">{title}</h1>
    <p className="text-fg-2 mb-6 text-base">{description}</p>
    {actions ? (
      <div className="mb-3 flex flex-wrap items-center gap-1.5">{actions}</div>
    ) : null}
    {children}
  </div>
);

interface SettingsSectionProps {
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  title: ReactNode;
  /** `danger` titles the section in red (DESIGN.md 10.3 danger zone). */
  tone?: "default" | "danger";
}

/** `.sblock`: an `h2` with a hairline under it, then rows or a form. */
const WebSection = ({
  title,
  description,
  tone = "default",
  className,
  children,
}: SettingsSectionProps) => (
  <section className={cn("mt-7 first:mt-0", className)}>
    <h2
      className={cn(
        "mb-1 border-b pb-2 text-base font-semibold",
        tone === "danger" && "text-red"
      )}
    >
      {title}
    </h2>
    {description ? (
      <p className="text-fg-2 mt-2 mb-1 text-sm">{description}</p>
    ) : null}
    {children}
  </section>
);

/** Desktop: a caption over a bordered group; its last row drops its rule. */
const DesktopSection = ({
  title,
  description,
  tone = "default",
  className,
  children,
}: SettingsSectionProps) => (
  <section className={cn("mt-7 first:mt-0", className)}>
    <h2
      className={cn(
        "mb-1.5 px-1 text-base font-semibold",
        tone === "danger" && "text-red"
      )}
    >
      {title}
    </h2>
    {description ? (
      <p className="text-fg-2 mb-2.5 px-1 text-sm">{description}</p>
    ) : null}
    <div className="bg-card rounded-xl border px-4 [&>*:last-child]:border-b-0">
      {children}
    </div>
  </section>
);

export const SettingsSection = IS_DESKTOP ? DesktopSection : WebSection;

interface SettingsRowProps {
  children?: ReactNode;
  className?: string;
  description?: ReactNode;
  /** Links the title to a control id so clicking the label focuses it. */
  htmlFor?: string;
  title: ReactNode;
}

/** `.srow`: label + description on the left, the control on the right. */
export const SettingsRow = ({
  title,
  description,
  htmlFor,
  className,
  children,
}: SettingsRowProps) => {
  const label = htmlFor ? (
    <label className="text-base font-medium" htmlFor={htmlFor}>
      {title}
    </label>
  ) : (
    <div className="text-base font-medium">{title}</div>
  );
  return (
    <div
      className={cn(
        "border-divider grid grid-cols-[minmax(0,1fr)_auto] items-center gap-6 border-b py-3.5 max-sm:grid-cols-1 max-sm:gap-2",
        className
      )}
    >
      <div className="min-w-0">
        {label}
        {description ? (
          <div className="text-fg-2 mt-0.5 text-sm">{description}</div>
        ) : null}
      </div>
      {children ? (
        <div className="flex items-center gap-2 max-sm:justify-start">
          {children}
        </div>
      ) : null}
    </div>
  );
};

interface SettingsFormProps {
  children: ReactNode;
  className?: string;
  onSubmit?: () => void;
}

/** Vertical form block (`max-w-[440px]`, 14px gaps) ending in a Save button. */
export const SettingsForm = ({
  onSubmit,
  className,
  children,
}: SettingsFormProps) => {
  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      onSubmit?.();
    },
    [onSubmit]
  );
  return (
    <form
      className={cn(
        "mt-4 flex max-w-[440px] flex-col gap-3.5",
        IS_DESKTOP && "mb-4",
        className
      )}
      onSubmit={handleSubmit}
    >
      {children}
    </form>
  );
};

interface SettingsNoteProps {
  children: ReactNode;
  className?: string;
}

/**
 * Note alert (DESIGN.md 5.18) for "stored on this device" / how-it-works
 * explanations: neutral, so a passing remark never reads as a warning.
 */
export const SettingsNote = ({ className, children }: SettingsNoteProps) => (
  <div
    className={cn(
      "bg-surface-2 text-fg-2 flex gap-2.5 rounded-lg px-3 py-2.5 text-sm",
      className
    )}
    role="note"
  >
    <Icon
      className="text-fg-3 mt-0.5 size-3.5 shrink-0"
      icon={InformationCircleIcon}
    />
    <span>{children}</span>
  </div>
);

interface SettingsPanelProps {
  children: ReactNode;
  className?: string;
}

/** Bordered `rounded-xl` panel for lists and tables (members, permissions). */
export const SettingsPanel = ({ className, children }: SettingsPanelProps) => (
  <div className={cn("mt-3 overflow-hidden rounded-xl border", className)}>
    {children}
  </div>
);
