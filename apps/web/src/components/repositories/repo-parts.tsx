import { cn } from "cn";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import type { SetupStatus } from "#/lib/mock-repositories.ts";
import { setupStatusInfo } from "#/lib/mock-repositories.ts";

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

export const SetupStatusBadge = ({ status }: { status: SetupStatus }) => {
  const info = setupStatusInfo[status];
  return (
    <Badge variant={info.variant}>
      {status === "building" ? (
        <Spinner className="size-2.5 border-[1.5px]" />
      ) : (
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      )}
      {info.label}
    </Badge>
  );
};

/** `acme/storefront` → owner in fg-3, repo in foreground. */
export const RepoName = ({ name }: { name: string }) => {
  const [owner, repo] = name.split("/");
  return (
    <>
      <span className="text-fg-3 font-normal">{owner}/</span>
      {repo}
    </>
  );
};
