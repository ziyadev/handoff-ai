import {
  Clock02Icon,
  GitBranchIcon,
  SourceCodeIcon,
  SquareLock01Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  RepoName,
  RepoTile,
  SetupStatusBadge,
} from "#/components/repositories/repo-parts.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { Repository } from "#/lib/repositories.ts";
import { formatAgo, sandboxSizeInfo } from "#/lib/repositories.ts";
import { useAgentRoles } from "#/lib/team.ts";

const MAX_STAGGER = 8;
const STAGGER_MS = 30;

const SetupSummary = ({ repo }: { repo: Repository }) => {
  const command = repo.installCommand ?? repo.testCommand;
  if (!command) {
    return <span className="text-fg-3">No setup commands yet</span>;
  }
  return (
    <code className="text-fg-2 min-w-0 truncate font-mono text-[11px]">
      {command}
    </code>
  );
};

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** Secrets, role restriction and sandbox size, only what's set. */
const FooterMeta = ({ repo }: { repo: Repository }) => {
  const { roles } = useAgentRoles();
  const live = new Set(roles.map((role) => role._id));
  const roleCount = repo.allowedRoleIds.filter((id) => live.has(id)).length;
  const parts = [
    repo.secrets.length > 0 ? plural(repo.secrets.length, "secret") : null,
    roleCount > 0 ? plural(roleCount, "role") : null,
    sandboxSizeInfo[repo.sandboxSize].label,
  ].filter((part): part is string => part !== null);
  return (
    <span className="text-fg-3 ml-auto shrink-0 tabular-nums">
      {parts.join(" · ")}
    </span>
  );
};

/** DESIGN.md 5.6 project card, as a link that opens the repo sheet. */
export const RepoCard = ({
  repo,
  index,
}: {
  index: number;
  repo: Repository;
}) => (
  <Link
    className={cn(
      "group bg-card animate-rise-in flex flex-col gap-3 rounded-xl border p-3.5 transition-[border-color,box-shadow,transform] duration-200 outline-none",
      "hover:border-border-strong hover:-translate-y-0.5 hover:shadow-[0_4px_12px_-6px_rgba(0,0,0,.1)]",
      "focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--brand-soft)]"
    )}
    resetScroll={false}
    search={{ repo: repo._id }}
    style={{
      animationDelay: `${Math.min(index, MAX_STAGGER) * STAGGER_MS}ms`,
    }}
    to="/settings/repositories"
  >
    <div className="flex items-start gap-3">
      <RepoTile />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-semibold">
          <RepoName name={repo.name} owner={repo.owner} />
          {repo.private ? (
            <Icon
              aria-label="Private"
              className="text-fg-4 ml-1.5 inline size-3 align-[-1px]"
              icon={SquareLock01Icon}
            />
          ) : null}
        </h3>
        <p className="text-fg-3 flex min-w-0 items-center gap-2.5 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1">
            <Icon className="size-3 shrink-0" icon={GitBranchIcon} />
            <span className="truncate font-mono text-[11px]">
              {repo.defaultBranch}
            </span>
          </span>
          {repo.language ? (
            <span className="inline-flex shrink-0 items-center gap-1">
              <Icon className="size-3" icon={SourceCodeIcon} />
              {repo.language}
            </span>
          ) : null}
          {repo.pushedAt ? (
            <span className="inline-flex shrink-0 items-center gap-1 max-sm:hidden">
              <Icon className="size-3" icon={Clock02Icon} />
              Updated {formatAgo(repo.pushedAt)}
            </span>
          ) : null}
        </p>
      </div>
      <SetupStatusBadge setup={repo.setup} />
    </div>
    {repo.description ? (
      <p className="text-fg-2 line-clamp-2 text-sm">{repo.description}</p>
    ) : (
      <p className="text-fg-3 text-sm">No description on GitHub.</p>
    )}
    <div className="border-divider mt-auto flex items-center gap-2.5 border-t pt-2.5 text-xs">
      <SetupSummary repo={repo} />
      <FooterMeta repo={repo} />
    </div>
  </Link>
);

/** Same footprint as `RepoCard` while the overview loads. */
export const RepoCardSkeleton = () => (
  <div className="bg-card flex flex-col gap-3 rounded-xl border p-3.5">
    <div className="flex items-start gap-3">
      <Skeleton className="size-9 rounded-xl" />
      <div className="flex flex-1 flex-col gap-1.5 pt-0.5">
        <Skeleton className="rounded-pill h-3.5 w-40" />
        <Skeleton className="rounded-pill h-3 w-28" />
      </div>
    </div>
    <div className="flex flex-col gap-1.5">
      <Skeleton className="rounded-pill h-3 w-full" />
      <Skeleton className="rounded-pill h-3 w-2/3" />
    </div>
    <div className="border-divider mt-auto border-t pt-2.5">
      <Skeleton className="rounded-pill h-3 w-36" />
    </div>
  </div>
);
