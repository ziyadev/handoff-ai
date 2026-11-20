import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  CodeIcon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
} from "lucide-react";
import {
  RepoName,
  RepoTile,
  SetupStatusBadge,
} from "#/components/repositories/repo-parts.tsx";
import type { AgentPullRequest, Repository } from "#/lib/mock-repositories.ts";

const prIcon = {
  open: GitPullRequestIcon,
  merged: GitMergeIcon,
  draft: GitPullRequestDraftIcon,
} as const;

const prTone = {
  open: "text-green",
  merged: "text-violet",
  draft: "text-fg-3",
} as const;

const LastPr = ({ pr }: { pr: AgentPullRequest | null }) => {
  if (!pr) {
    return <span className="text-fg-3">No agent pull requests yet</span>;
  }
  const Icon = prIcon[pr.state];
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon
        aria-label={`${pr.state} pull request`}
        className={cn("size-3.5 shrink-0", prTone[pr.state])}
      />
      <span className="text-fg-3 font-mono text-[11px]">#{pr.number}</span>
      <span className="text-fg-2 min-w-0 truncate">{pr.title}</span>
      <span className="text-fg-3 shrink-0">
        · {pr.author}, {pr.when}
      </span>
    </span>
  );
};

const Count = ({ label, value }: { label: string; value: number }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-fg-3 text-xs">{label}</dt>
    <dd className="text-base font-semibold tabular-nums">{value}</dd>
  </div>
);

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
    search={{ repo: repo.id }}
    style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
    to="/repositories"
  >
    <div className="flex items-start gap-3">
      <RepoTile />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-semibold">
          <RepoName name={repo.name} />
        </h3>
        <p className="text-fg-3 flex items-center gap-2.5 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranchIcon aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate font-mono text-[11px]">
              {repo.defaultBranch}
            </span>
          </span>
          <span className="inline-flex items-center gap-1">
            <CodeIcon aria-hidden="true" className="size-3" />
            {repo.language}
          </span>
        </p>
      </div>
      <SetupStatusBadge status={repo.setupStatus} />
    </div>
    <p className="text-fg-2 line-clamp-2 text-sm">{repo.description}</p>
    <dl className="grid grid-cols-2 gap-2">
      <Count label="Open threads" value={repo.openThreads} />
      <Count label="Active sessions" value={repo.activeSessions} />
    </dl>
    <div className="border-divider mt-auto flex items-center border-t pt-2.5 text-xs">
      <LastPr pr={repo.lastAgentPr} />
    </div>
  </Link>
);
