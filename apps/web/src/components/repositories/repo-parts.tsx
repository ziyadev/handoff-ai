import {
  Folder01Icon,
  Globe02Icon,
  SquareLock01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "#/components/ui/avatar.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { RepoSetup } from "#/lib/repositories.ts";
import { prepStepLabel, setupStateInfo } from "#/lib/repositories.ts";

/**
 * Neutral icon tile with the GitHub mark, or a folder for a local folder
 * (same recipe as HarnessTile).
 */
export const RepoTile = ({
  size = 36,
  className,
  local = false,
}: {
  className?: string;
  /** A folder on this computer (desktop app). */
  local?: boolean;
  size?: number;
}) => (
  <span
    aria-hidden="true"
    className={cn(
      "bg-surface-2 grid shrink-0 place-items-center rounded-xl border",
      className
    )}
    style={{ width: size, height: size }}
  >
    {local ? (
      <Icon
        className="text-fg-2"
        icon={Folder01Icon}
        size={Math.round(size * 0.5)}
      />
    ) : (
      <IntegrationIcon name="github" size={Math.round(size * 0.5)} />
    )}
  </span>
);

/** `acme/storefront` → owner in fg-3, repo in foreground. */
export const RepoName = ({ owner, name }: { name: string; owner: string }) => (
  <>
    <span className="text-fg-3 font-normal">{owner}/</span>
    {name}
  </>
);

export const VisibilityBadge = ({ isPrivate }: { isPrivate: boolean }) =>
  isPrivate ? (
    <Badge>
      <Icon icon={SquareLock01Icon} />
      Private
    </Badge>
  ) : (
    <Badge>
      <Icon icon={Globe02Icon} />
      Public
    </Badge>
  );

/** GitHub account avatar: round for users, rounded square for orgs. */
export const AccountAvatar = ({
  login,
  avatarUrl,
  isOrg,
  size = 22,
}: {
  avatarUrl: string | null;
  isOrg: boolean;
  login: string;
  size?: number;
}) => (
  <Avatar
    className={cn(
      "shadow-[0_0_0_1px_var(--border)]",
      isOrg ? "rounded-md" : "rounded-full"
    )}
    style={{ width: size, height: size }}
  >
    {avatarUrl ? <AvatarImage alt="" src={avatarUrl} /> : null}
    <AvatarFallback
      className={cn(
        "bg-surface-3 text-fg-2 text-[10px] font-semibold uppercase",
        isOrg ? "rounded-md" : "rounded-full"
      )}
    >
      {login.slice(0, 1)}
    </AvatarFallback>
  </Avatar>
);

/** Sandbox status: dot + label, or a spinner and the current step while building. */
export const SetupStatusBadge = ({ setup }: { setup: RepoSetup }) => {
  const info = setupStateInfo[setup.state];
  if (setup.state === "building") {
    const label = setup.step ? `${prepStepLabel[setup.step]}…` : "Building…";
    return (
      <Badge variant={info.variant}>
        <Spinner className="size-2.5 border-[1.5px]" />
        {label}
      </Badge>
    );
  }
  return (
    <Badge variant={info.variant}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {info.label}
    </Badge>
  );
};
