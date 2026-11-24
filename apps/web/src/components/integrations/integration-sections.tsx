import { ArrowRight01Icon, ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { CSSProperties, ReactNode } from "react";
import { useCallback } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { formatRelative } from "#/components/harnesses/harness-ui.tsx";
import { IntegrationCard } from "#/components/integrations/integration-card.tsx";
import {
  IntegrationTile,
  VerifiedMark,
} from "#/components/integrations/integration-ui.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  IntegrationCategory,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";
import {
  categoryLabel,
  INTEGRATION_CATEGORIES,
  scopeLabel,
} from "#/lib/integration-types.ts";
import { enabledToolCount, totalToolCount } from "#/lib/integrations.ts";
import { usedByText, useMcpUsage } from "#/lib/orchestrator-mcp.ts";

const LOGO_STACK = 4;
const MAX_STAGGER = 8;
const STAGGER_MS = 30;

/** One line under each category heading. */
export const categoryBlurb: Record<IntegrationCategory, string> = {
  observability: "Errors, traces and alerts, so fixes start from evidence.",
  "dev-tools": "Repos, browsers and docs agents reach for while coding.",
  "project-management": "Tickets and plans that stay in step with the work.",
  communication: "Post updates where your team already talks.",
  data: "Databases and analytics, read-only by default.",
  design: "Frames and tokens to build UI that matches.",
  cloud: "Deploys, logs and infra your agents can check.",
  productivity: "Docs, mail and calendars for the context around the code.",
  "crm-support": "Customer threads that turn into fixes.",
};

/** Section heading with a one-line description and an optional action. */
export const Shelf = ({
  title,
  description,
  action,
  children,
  className,
}: {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  title: string;
}) => (
  <section aria-label={title} className={cn("mb-10", className)}>
    <div className="mb-3.5 flex items-end gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-md font-semibold tracking-[-0.01em]">{title}</h2>
        {description ? (
          <p className="text-fg-3 mt-0.5 text-sm">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
    {children}
  </section>
);

/** "Show all →" link-style action for a shelf header. */
export const ShowAllButton = ({
  onClick,
  label = "Show all",
  count,
}: {
  count?: number;
  label?: string;
  onClick: () => void;
}) => (
  <button
    className="text-fg-2 hover:text-foreground group/all inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-sm font-medium transition-colors outline-none focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
    onClick={onClick}
    type="button"
  >
    {label}
    {count === undefined ? null : (
      <span className="text-fg-4 tabular-nums">{count}</span>
    )}
    <Icon
      className="size-3.5 transition-transform duration-200 group-hover/all:translate-x-0.5"
      icon={ArrowRight02Icon}
    />
  </button>
);

export const CardGrid = ({
  integrations,
}: {
  integrations: readonly IntegrationWithConnection[];
}) => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3">
    {integrations.map((integration, index) => (
      <IntegrationCard
        index={index}
        integration={integration}
        key={integration.id}
      />
    ))}
  </div>
);

const CategoryTile = ({
  category,
  members,
  onPick,
}: {
  category: IntegrationCategory;
  members: readonly IntegrationWithConnection[];
  onPick: (category: IntegrationCategory) => void;
}) => {
  const pick = useCallback(() => onPick(category), [onPick, category]);
  const [lead] = members;
  const style = {
    "--brand-c": lead?.brandColor ?? "var(--brand)",
  } as CSSProperties;
  return (
    <button
      className="group bg-card focus-visible:border-ring relative isolate flex min-h-[132px] flex-col overflow-hidden rounded-xl border p-4 text-left transition-[border-color,box-shadow,transform] duration-200 outline-none hover:-translate-y-0.5 hover:border-[color-mix(in_oklab,var(--brand-c)_28%,var(--border-strong))] hover:shadow-[0_8px_20px_-12px_rgba(0,0,0,.18)] focus-visible:shadow-[0_0_0_3px_var(--brand-soft)] motion-reduce:hover:translate-y-0"
      onClick={pick}
      style={style}
      type="button"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-[1] bg-[radial-gradient(220px_120px_at_100%_0%,color-mix(in_oklab,var(--brand-c)_10%,transparent),transparent_75%)] opacity-60 transition-opacity duration-300 group-hover:opacity-100"
      />
      <span aria-hidden="true" className="flex items-center">
        {members.slice(0, LOGO_STACK).map((member, index) => (
          <span
            className="bg-background ring-card grid size-8 place-items-center rounded-[9px] border ring-2"
            key={member.id}
            style={{
              marginLeft: index === 0 ? 0 : -6,
              zIndex: LOGO_STACK - index,
            }}
          >
            <IntegrationIcon name={member.icon} size={16} />
          </span>
        ))}
        {members.length > LOGO_STACK ? (
          <span className="text-fg-3 ml-2 text-xs tabular-nums">
            +{members.length - LOGO_STACK}
          </span>
        ) : null}
      </span>
      <span className="mt-auto pt-4">
        <span className="flex items-center gap-1.5">
          <span className="text-base font-semibold">
            {categoryLabel[category]}
          </span>
          <span className="text-fg-4 text-xs tabular-nums">
            {members.length}
          </span>
          <Icon
            className="text-fg-4 group-hover:text-fg-2 ml-auto size-4 transition-[transform,color] duration-200 group-hover:translate-x-0.5"
            icon={ArrowRight01Icon}
          />
        </span>
        <span className="text-fg-3 mt-0.5 line-clamp-1 block text-sm">
          {categoryBlurb[category]}
        </span>
      </span>
    </button>
  );
};

/** Browse-by-category tiles: logo stack, heading, blurb, count. */
export const CategoryGrid = ({
  integrations,
  onPick,
}: {
  integrations: readonly IntegrationWithConnection[];
  onPick: (category: IntegrationCategory) => void;
}) => (
  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {INTEGRATION_CATEGORIES.map((category) => {
      const members = integrations.filter(
        (item) =>
          item.categories.includes(category) && item.status !== "coming-soon"
      );
      if (members.length === 0) {
        return null;
      }
      return (
        <CategoryTile
          category={category}
          key={category}
          members={members}
          onPick={onPick}
        />
      );
    })}
  </div>
);

const HealthCell = ({
  integration,
}: {
  integration: IntegrationWithConnection;
}) => {
  const expired = integration.connection?.health === "auth-expired";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-sm",
        expired ? "text-amber" : "text-fg-2"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          expired
            ? "bg-amber"
            : "bg-green shadow-[0_0_0_3px_color-mix(in_srgb,var(--green)_18%,transparent)]"
        )}
      />
      {expired ? "Auth expired" : "Healthy"}
    </span>
  );
};

const headCell = "text-fg-3 text-xs font-medium";
const rowGrid =
  "grid grid-cols-[minmax(0,1.6fr)_minmax(0,1.3fr)_110px_96px_96px_20px] items-center gap-4 max-md:grid-cols-[minmax(0,1fr)_auto_20px]";

const ConnectedRow = ({
  integration,
  index,
  usedBy,
}: {
  index: number;
  integration: IntegrationWithConnection;
  /** Orchestrators and roles that use it (workspace connections only). */
  usedBy: string | null;
}) => {
  const { connection } = integration;
  if (!connection) {
    return null;
  }
  // Servers without a published list discover tools at connect time.
  const enabled = enabledToolCount(integration) ?? "–";
  const total = totalToolCount(integration) ?? "–";
  const lastUsed = connection.lastUsedAt
    ? formatRelative(connection.lastUsedAt)
    : "Never";
  return (
    <li
      className="animate-rise-in border-divider border-b last:border-b-0"
      style={{
        animationDelay: `${Math.min(index, MAX_STAGGER) * STAGGER_MS}ms`,
      }}
    >
      <Link
        className={cn(
          rowGrid,
          "hover:bg-surface-2 focus-visible:bg-surface-2 group min-h-14 px-4 py-2.5 transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
        )}
        resetScroll={false}
        search={{ mcp: integration.id }}
        to="/settings/mcps"
      >
        <span className="flex min-w-0 items-center gap-3">
          <IntegrationTile icon={integration.icon} size={32} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-base font-semibold">
                {integration.name}
              </span>
              <VerifiedMark integration={integration} size={13} />
            </span>
            <span className="text-fg-3 block truncate text-xs md:hidden">
              {connection.account.email ?? connection.account.name} · {enabled}/
              {total} tools · {lastUsed}
            </span>
            <span className="text-fg-3 block truncate text-xs max-md:hidden">
              {scopeLabel[connection.scope]} · by {connection.connectedBy}
            </span>
            {usedBy ? (
              <span className="text-fg-3 block truncate text-xs">
                Used by {usedBy}
              </span>
            ) : null}
          </span>
        </span>
        <span className="min-w-0 max-md:hidden">
          <span className="block truncate text-sm">
            {connection.account.name}
          </span>
          {connection.account.email &&
          connection.account.email !== connection.account.name ? (
            <span className="text-fg-3 block truncate text-xs">
              {connection.account.email}
            </span>
          ) : null}
        </span>
        <HealthCell integration={integration} />
        <span className="text-fg-2 text-sm tabular-nums max-md:hidden">
          {enabled}
          <span className="text-fg-4">/{total}</span>
        </span>
        <span className="text-fg-2 text-sm tabular-nums max-md:hidden">
          {lastUsed}
        </span>
        <Icon
          className="text-fg-4 group-hover:text-fg-2 size-4 justify-self-end transition-colors"
          icon={ArrowRight01Icon}
        />
      </Link>
    </li>
  );
};

/** Manage view for the Connected tab: table-style rows (DESIGN.md 5.8). */
export const ConnectedTable = ({
  integrations,
}: {
  integrations: readonly IntegrationWithConnection[];
}) => {
  const usage = useMcpUsage();
  return (
    <div className="bg-card overflow-hidden rounded-xl border">
      <div
        aria-hidden="true"
        className={cn(
          rowGrid,
          "border-divider bg-sunken h-[34px] border-b px-4 max-md:hidden"
        )}
      >
        <span className={headCell}>MCP server</span>
        <span className={headCell}>Account</span>
        <span className={headCell}>Health</span>
        <span className={headCell}>Tools on</span>
        <span className={headCell}>Last used</span>
        <span />
      </div>
      <ul aria-label="Connected MCP servers">
        {integrations.map((integration, index) => (
          <ConnectedRow
            index={index}
            integration={integration}
            key={integration.id}
            usedBy={
              integration.connection?.scope === "workspace"
                ? usedByText(usage.get(integration.id))
                : null
            }
          />
        ))}
      </ul>
    </div>
  );
};
