import { Add01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { CSSProperties } from "react";
import {
  IntegrationStatusBadge,
  IntegrationTile,
  VerifiedMark,
} from "#/components/integrations/integration-ui.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { IntegrationWithConnection } from "#/lib/integration-types.ts";
import { authLabel } from "#/lib/integration-types.ts";

const MAX_STAGGER = 8;
const STAGGER_MS = 30;

const toolsLabel = (count: number | null) => {
  if (count === null) {
    return "Tool list not published";
  }
  return count === 1 ? "1 tool" : `${count} tools`;
};

/**
 * DESIGN.md 5.6 card, laid out horizontally. The name is the link (stretched
 * over the card with `after:`), so the hover "+" quick-connect button can sit
 * on top without nesting interactive elements.
 */
export const IntegrationCard = ({
  integration,
  index = 0,
}: {
  index?: number;
  integration: IntegrationWithConnection;
}) => {
  const comingSoon = integration.status === "coming-soon";
  const canQuickConnect = integration.status === "available";
  const style = {
    "--brand-c": integration.brandColor,
    animationDelay: `${Math.min(index, MAX_STAGGER) * STAGGER_MS}ms`,
  } as CSSProperties;
  return (
    <article
      className={cn(
        "group bg-card animate-rise-in relative isolate flex gap-3 overflow-hidden rounded-xl border p-3.5 transition-[border-color,box-shadow,transform] duration-200",
        "hover:-translate-y-0.5 hover:border-[color-mix(in_oklab,var(--brand-c)_30%,var(--border-strong))] hover:shadow-[0_8px_20px_-12px_color-mix(in_oklab,var(--brand-c)_45%,rgba(0,0,0,.25))] motion-reduce:hover:translate-y-0",
        "has-[a:focus-visible]:border-ring has-[a:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]"
      )}
      style={style}
    >
      {/* Brand accent: a top-edge line and a corner glow that fade in on hover. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-[1] bg-[radial-gradient(180px_110px_at_0%_0%,color-mix(in_oklab,var(--brand-c)_13%,transparent),transparent_75%)] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--brand-c)_70%,transparent)_30%,color-mix(in_oklab,var(--brand-c)_70%,transparent)_70%,transparent)] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      />
      <IntegrationTile
        className={cn(comingSoon && "opacity-70")}
        icon={integration.icon}
        size={40}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-1.5 pr-7">
          <h3 className="min-w-0 truncate text-base font-semibold">
            <Link
              className="outline-none after:absolute after:inset-0 after:rounded-xl"
              resetScroll={false}
              search={{ mcp: integration.id }}
              to="/settings/mcps"
            >
              {integration.name}
            </Link>
          </h3>
          <VerifiedMark integration={integration} size={13} />
          <IntegrationStatusBadge integration={integration} />
        </div>
        <p className="text-fg-2 line-clamp-2 min-h-[2lh] text-sm">
          {integration.description}
        </p>
        <p className="text-fg-3 mt-1 flex min-w-0 items-center gap-1.5 text-xs">
          <span className="truncate">by {integration.vendor}</span>
          <span aria-hidden="true" className="text-fg-4">
            ·
          </span>
          <span className="shrink-0">{authLabel[integration.auth]}</span>
          <span aria-hidden="true" className="text-fg-4">
            ·
          </span>
          <span className="shrink-0 tabular-nums">
            {toolsLabel(integration.toolCount)}
          </span>
        </p>
      </div>
      {canQuickConnect ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              aria-label={`Connect ${integration.name}`}
              className={cn(
                "bg-background text-fg-2 hover:text-foreground hover:bg-surface-2 absolute top-3 right-3 z-[1] grid size-6.5 place-items-center rounded-md border shadow-xs transition-[opacity,background,color] outline-none",
                "focus-visible:border-ring opacity-100 focus-visible:opacity-100 focus-visible:shadow-[0_0_0_3px_var(--brand-soft)] sm:opacity-0 sm:group-hover:opacity-100"
              )}
              resetScroll={false}
              search={{ mcp: integration.id, connect: true }}
              to="/settings/mcps"
            >
              <Icon className="size-3.5" icon={Add01Icon} />
            </Link>
          </TooltipTrigger>
          <TooltipContent>Connect</TooltipContent>
        </Tooltip>
      ) : null}
    </article>
  );
};
