import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  BadgeCheckIcon,
  GlobeIcon,
  KeyRoundIcon,
  LogInIcon,
  ServerIcon,
  TerminalIcon,
  UnlockIcon,
} from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type {
  IntegrationAuth,
  IntegrationDefinition,
  IntegrationTransport,
  IntegrationWithConnection,
} from "#/lib/integration-types.ts";

const LOGO_RATIO = 0.56;

/** Radius follows DESIGN.md 3.4 icon tiles: 7px @28, 9px @36, 12px @48. */
const tileRadius = (size: number) => {
  if (size >= 48) {
    return 12;
  }
  if (size >= 36) {
    return 9;
  }
  return size >= 28 ? 7 : 5;
};

/** Logo on a neutral tile (unknown logos fall back to a letter). */
export const IntegrationTile = ({
  icon,
  size = 36,
  className,
}: {
  className?: string;
  icon: string;
  size?: number;
}) => (
  <span
    aria-hidden="true"
    className={cn(
      "bg-surface-2 grid shrink-0 place-items-center border",
      className
    )}
    style={{ width: size, height: size, borderRadius: tileRadius(size) }}
  >
    <IntegrationIcon name={icon} size={Math.round(size * LOGO_RATIO)} />
  </span>
);

/** Blue check for servers published by the vendor itself. */
export const VerifiedMark = ({
  integration,
  size = 14,
}: {
  integration: IntegrationDefinition;
  size?: number;
}) => {
  if (!integration.official) {
    return null;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="relative z-[1] inline-grid shrink-0 place-items-center">
          <BadgeCheckIcon
            aria-label={`Verified: published by ${integration.vendor}`}
            className="text-blue"
            role="img"
            style={{ width: size, height: size }}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent>Published by {integration.vendor}</TooltipContent>
    </Tooltip>
  );
};

const Dot = () => <span className="size-1.5 rounded-full bg-current" />;

/** Connection state; renders nothing for plain "available". */
export const IntegrationStatusBadge = ({
  integration,
}: {
  integration: IntegrationWithConnection;
}) => {
  const { connection, status } = integration;
  if (connection?.health === "auth-expired") {
    return (
      <Badge variant="amber">
        <Dot />
        Expired
      </Badge>
    );
  }
  if (status === "connected") {
    return (
      <Badge variant="green">
        <Dot />
        Connected
      </Badge>
    );
  }
  if (status === "coming-soon") {
    return <Badge variant="violet">Coming soon</Badge>;
  }
  return null;
};

export const authIcon: Record<IntegrationAuth, LucideIcon> = {
  oauth: LogInIcon,
  "api-key": KeyRoundIcon,
  none: UnlockIcon,
};

export const transportIcon: Record<IntegrationTransport, LucideIcon> = {
  remote: GlobeIcon,
  stdio: TerminalIcon,
  both: ServerIcon,
};

/** Small Read / Write tag next to a tool; dotted when inferred from docs. */
export const AccessTag = ({
  readOnly,
  inferred = false,
}: {
  inferred?: boolean;
  readOnly: boolean;
}) => {
  const tag = (
    <span
      className={cn(
        "inline-flex h-4 shrink-0 items-center rounded-[4px] px-1 text-[10px] font-semibold tracking-[0.04em] uppercase",
        readOnly
          ? "text-fg-3 bg-surface-3"
          : "text-amber bg-[color-mix(in_srgb,var(--amber)_12%,transparent)]",
        inferred && "underline decoration-dotted underline-offset-2"
      )}
    >
      {readOnly ? "Read" : "Write"}
    </span>
  );
  if (!inferred) {
    return tag;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{tag}</TooltipTrigger>
      <TooltipContent>Inferred from docs</TooltipContent>
    </Tooltip>
  );
};
