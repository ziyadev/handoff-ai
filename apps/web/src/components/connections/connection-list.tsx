import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "#/components/ui/button.tsx";

// The Connections page's shared parts: a titled section and one-line rows.
// A row says what it is and whether it works; everything else is behind it.

/** Search params of /settings/connections that open a detail sheet. */
export interface ConnectionSearch {
  connect?: boolean;
  harness?: string;
  mcp?: string;
  repo?: string;
}

interface ConnectionSectionProps {
  /** Right of the title: the section's one main action. */
  action?: ReactNode;
  children: ReactNode;
  description: string;
  /** Anchor (`/settings/connections#agents`). */
  id: string;
  title: string;
}

export const ConnectionSection = ({
  action,
  children,
  description,
  id,
  title,
}: ConnectionSectionProps) => (
  <section
    aria-labelledby={`${id}-title`}
    className="mt-9 scroll-mt-4 first:mt-0"
    id={id}
  >
    <div className="mb-3 flex flex-wrap items-end gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="text-md font-semibold" id={`${id}-title`}>
          {title}
        </h2>
        <p className="text-fg-2 text-sm">{description}</p>
      </div>
      {action}
    </div>
    {children}
  </section>
);

export const ConnectionRows = ({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) => (
  <ul
    aria-label={label}
    className="bg-card divide-divider divide-y overflow-hidden rounded-xl border"
  >
    {children}
  </ul>
);

interface ConnectionRowProps {
  /** Shown instead of `status`: a button that starts connecting right away. */
  connect?: { label: string; name: string; search: ConnectionSearch };
  icon: ReactNode;
  meta: string;
  /** Opens the details. */
  search: ConnectionSearch;
  status?: ReactNode;
  title: string;
}

export const ConnectionRow = ({
  connect,
  icon,
  meta,
  search,
  status,
  title,
}: ConnectionRowProps) => (
  <li className="hover:bg-surface-2 relative flex min-h-14 items-center gap-3 px-3.5 py-2 transition-colors has-[a[data-row]:focus-visible]:shadow-[inset_0_0_0_2px_var(--ring)]">
    {icon}
    <span className="flex min-w-0 flex-1 flex-col">
      <Link
        className="truncate text-base font-medium outline-none after:absolute after:inset-0"
        data-row
        resetScroll={false}
        search={search}
        to="/settings/connections"
      >
        {title}
      </Link>
      <span className="text-fg-3 truncate text-sm">{meta}</span>
    </span>
    {connect ? (
      <Button
        asChild
        className="relative shrink-0"
        size="sm"
        variant="secondary"
      >
        <Link
          aria-label={`${connect.label} ${connect.name}`}
          resetScroll={false}
          search={connect.search}
          to="/settings/connections"
        >
          {connect.label}
        </Link>
      </Button>
    ) : (
      <span className="shrink-0">{status}</span>
    )}
  </li>
);
