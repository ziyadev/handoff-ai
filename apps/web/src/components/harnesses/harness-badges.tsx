import { CloudIcon, TerminalIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import {
  HarnessIcon,
  ProviderIcon,
} from "#/components/brand-icons/brand-icon.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type {
  HarnessRuntime,
  HarnessWithConnection,
} from "#/lib/harness-types.ts";
import { runtimeLabel } from "#/lib/harness-types.ts";

const PROVIDER_PREFIX = "provider:";
const LOGO_RATIO = 0.56;

interface HarnessLogoProps {
  className?: string;
  /** `HarnessIcon` id or `provider:<id>`. */
  icon: string;
  size?: number;
}

export const HarnessLogo = ({
  icon,
  size = 16,
  className,
}: HarnessLogoProps) =>
  icon.startsWith(PROVIDER_PREFIX) ? (
    <ProviderIcon
      className={className}
      provider={icon.slice(PROVIDER_PREFIX.length)}
      size={size}
    />
  ) : (
    <HarnessIcon className={className} harness={icon} size={size} />
  );

/** Radius follows DESIGN.md 3.4 icon tiles: 7px @28, 9px @36, 12px @48. */
const tileRadius = (size: number) => {
  if (size >= 48) {
    return 12;
  }
  return size >= 36 ? 9 : 7;
};

export const HarnessTile = ({
  icon,
  size = 36,
  className,
}: HarnessLogoProps) => (
  <span
    aria-hidden="true"
    className={cn(
      "bg-surface-2 grid shrink-0 place-items-center border",
      className
    )}
    style={{ width: size, height: size, borderRadius: tileRadius(size) }}
  >
    <HarnessLogo icon={icon} size={Math.round(size * LOGO_RATIO)} />
  </span>
);

const Dot = () => <span className="size-1.5 rounded-full bg-current" />;

export const HarnessStatusBadge = ({
  harness,
}: {
  harness: HarnessWithConnection;
}) => {
  const { connection, status } = harness;
  if (connection?.health === "auth-expired") {
    return (
      <Badge variant="amber">
        <Dot />
        Expired
      </Badge>
    );
  }
  if (connection?.health === "error") {
    return (
      <Badge variant="red">
        <Dot />
        Error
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
  return <Badge>Not connected</Badge>;
};

const runtimeIcon: Record<HarnessRuntime, AppIcon> = {
  local: TerminalIcon,
  cloud: CloudIcon,
};

export const RuntimePill = ({ runtime }: { runtime: HarnessRuntime }) => (
  <span className="bg-background text-fg-2 rounded-pill inline-flex h-5 items-center gap-1 border px-1.5 text-xs">
    <Icon className="text-fg-3 size-3" icon={runtimeIcon[runtime]} />
    {runtimeLabel[runtime]}
  </span>
);
