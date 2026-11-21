import { cn } from "cn";
import { GlobeIcon, LockIcon } from "lucide-react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "#/components/ui/avatar.tsx";
import { Badge } from "#/components/ui/badge.tsx";

/** Neutral icon tile with the GitHub mark (same recipe as HarnessTile). */
export const RepoTile = ({
  size = 36,
  className,
}: {
  className?: string;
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
    <IntegrationIcon name="github" size={Math.round(size * 0.5)} />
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
      <LockIcon aria-hidden="true" />
      Private
    </Badge>
  ) : (
    <Badge>
      <GlobeIcon aria-hidden="true" />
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
