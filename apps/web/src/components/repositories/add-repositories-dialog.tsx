import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  AlertCircleIcon,
  LinkSquare02Icon,
  Search01Icon,
  SquareLock01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useAction } from "convex/react";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  AccountAvatar,
  RepoName,
} from "#/components/repositories/repo-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { AvailableAccount, AvailableRepo } from "#/lib/repositories.ts";
import {
  errorMessage,
  formatAgo,
  MAX_REPOS_PER_ADD,
} from "#/lib/repositories.ts";

const SKELETON_ROWS = ["a", "b", "c", "d", "e"] as const;

const keyOf = (installationId: string, githubRepoId: number) =>
  `${installationId}:${githubRepoId}`;

const newestFirst = (a: AvailableRepo, b: AvailableRepo) =>
  (b.pushedAt ?? 0) - (a.pushedAt ?? 0);

const repoMeta = (repo: AvailableRepo) =>
  [repo.language, repo.pushedAt ? formatAgo(repo.pushedAt) : null]
    .filter(Boolean)
    .join(" · ");

const RepoOption = ({
  repo,
  optionKey,
  selected,
  onToggle,
}: {
  onToggle: (key: string) => void;
  optionKey: string;
  repo: AvailableRepo;
  selected: boolean;
}) => {
  const toggle = useCallback(() => onToggle(optionKey), [onToggle, optionKey]);
  const checked = selected || repo.added;
  const meta = repoMeta(repo);
  return (
    <li className="border-divider border-t first:border-t-0">
      <button
        aria-pressed={checked}
        className={cn(
          "focus-visible:bg-surface-2 flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-left transition-colors outline-none disabled:cursor-default",
          selected ? "bg-brand-soft" : "enabled:hover:bg-surface-2"
        )}
        disabled={repo.added}
        onClick={toggle}
        type="button"
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid size-[15px] shrink-0 place-items-center rounded-sm border-[1.5px]",
            checked
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border-strong",
            repo.added && "opacity-45"
          )}
        >
          {checked ? (
            <Icon className="size-2.5" icon={Tick02Icon} strokeWidth={3} />
          ) : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 truncate text-base font-[450]">
            <span className="truncate">
              <RepoName name={repo.name} owner={repo.owner} />
            </span>
            {repo.private ? (
              <Icon
                aria-label="Private"
                className="text-fg-4 size-3 shrink-0"
                icon={SquareLock01Icon}
              />
            ) : null}
          </span>
          {repo.description ? (
            <span className="text-fg-3 block truncate text-xs">
              {repo.description}
            </span>
          ) : null}
        </span>
        {repo.added ? (
          <span className="text-fg-3 shrink-0 text-xs font-medium">Added</span>
        ) : (
          <span className="text-fg-3 shrink-0 text-xs max-sm:hidden">
            {meta}
          </span>
        )}
      </button>
    </li>
  );
};

const AccountGroup = ({
  account,
  repos,
  selected,
  onToggle,
}: {
  account: AvailableAccount;
  onToggle: (key: string) => void;
  repos: AvailableRepo[];
  selected: ReadonlySet<string>;
}) => (
  <section className="flex flex-col gap-1.5">
    <h3 className="flex items-center gap-2 text-sm font-medium">
      <AccountAvatar
        avatarUrl={account.accountAvatarUrl}
        isOrg={account.accountType === "Organization"}
        login={account.accountLogin}
        size={18}
      />
      {account.accountLogin}
      <span className="text-fg-3 text-xs font-normal tabular-nums">
        {account.repos.length}
      </span>
    </h3>
    {account.error ? (
      <p className="text-red flex items-start gap-1 text-xs" role="alert">
        <Icon className="mt-px size-3 shrink-0" icon={AlertCircleIcon} />
        {account.error}
      </p>
    ) : null}
    {repos.length > 0 ? (
      <ul className="overflow-hidden rounded-xl border">
        {repos.map((repo) => {
          const key = keyOf(account.installationId, repo.githubRepoId);
          return (
            <RepoOption
              key={key}
              onToggle={onToggle}
              optionKey={key}
              repo={repo}
              selected={selected.has(key)}
            />
          );
        })}
      </ul>
    ) : null}
    {repos.length === 0 && !account.error ? (
      <p className="text-fg-3 rounded-xl border border-dashed px-3 py-2.5 text-sm">
        No repositories match.
      </p>
    ) : null}
  </section>
);

const ListSkeleton = () => (
  <div className="flex flex-col gap-1.5">
    <div className="flex items-center gap-2">
      <Skeleton className="size-[18px] rounded-md" />
      <Skeleton className="rounded-pill h-3.5 w-24" />
    </div>
    <ul className="overflow-hidden rounded-xl border">
      {SKELETON_ROWS.map((row) => (
        <li
          className="border-divider flex h-10 items-center gap-2.5 border-t px-3 first:border-t-0"
          key={row}
        >
          <Skeleton className="size-[15px] rounded-sm" />
          <Skeleton className="rounded-pill h-3.5 w-48 max-w-[60%]" />
          <Skeleton className="rounded-pill ml-auto h-3 w-16" />
        </li>
      ))}
    </ul>
  </div>
);

const ManageLinks = ({ accounts }: { accounts: AvailableAccount[] }) => {
  const [single] = accounts;
  if (accounts.length === 1 && single) {
    return (
      <p className="text-fg-3 flex flex-wrap items-center gap-1.5 text-xs">
        Missing a repository?
        <a
          className="text-primary inline-flex items-center gap-1 underline-offset-3 hover:underline"
          href={single.manageUrl}
          rel="noopener noreferrer"
          target="_blank"
        >
          Configure access on GitHub
          <Icon className="size-3" icon={LinkSquare02Icon} />
        </a>
      </p>
    );
  }
  return (
    <p className="text-fg-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
      Missing a repository? Configure access on GitHub:
      {accounts.map((account) => (
        <a
          className="text-primary inline-flex items-center gap-1 underline-offset-3 hover:underline"
          href={account.manageUrl}
          key={account.installationId}
          rel="noopener noreferrer"
          target="_blank"
        >
          {account.accountLogin}
          <Icon className="size-3" icon={LinkSquare02Icon} />
        </a>
      ))}
    </p>
  );
};

const addLabel = (count: number) => {
  if (count === 0) {
    return "Add repositories";
  }
  return count === 1 ? "Add 1 repository" : `Add ${count} repositories`;
};

interface PickerProps {
  connecting: boolean;
  onClose: () => void;
  onConnectAnother: () => void;
}

/**
 * The dialog body. Radix mounts it only while the dialog is open, so every open
 * re-reads what the GitHub App can see (`gcTime: 0`) and starts with a clean
 * selection.
 */
const RepoPicker = ({ onClose, onConnectAnother, connecting }: PickerProps) => {
  const listAvailable = useAction(api.githubApp.listAvailable);
  const addRepositories = useAction(api.githubApp.addRepositories);
  const available = useQuery({
    queryKey: ["githubApp", "listAvailable"],
    queryFn: () => listAvailable({}),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);

  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const toggle = useCallback((key: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
        return next;
      }
      if (next.size >= MAX_REPOS_PER_ADD) {
        toast.error(`Add up to ${MAX_REPOS_PER_ADD} repositories at a time`);
        return current;
      }
      next.add(key);
      return next;
    });
  }, []);
  const retry = useCallback(() => available.refetch(), [available]);

  const accounts = available.data?.accounts;
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (accounts ?? []).map((account) => ({
      account,
      repos: account.repos
        .filter(
          (repo) =>
            !needle ||
            repo.fullName.toLowerCase().includes(needle) ||
            (repo.description ?? "").toLowerCase().includes(needle)
        )
        .sort(newestFirst),
    }));
  }, [accounts, query]);

  const add = useCallback(async () => {
    const repos = [...selected].map((key) => {
      const [installationId = "", githubRepoId = ""] = key.split(":");
      return {
        installationId: installationId as Id<"githubInstallations">,
        githubRepoId: Number(githubRepoId),
      };
    });
    setAdding(true);
    try {
      const { added } = await addRepositories({ repos });
      toast.success(
        added === 1 ? "Added 1 repository" : `Added ${added} repositories`
      );
      onClose();
    } catch (error) {
      toast.error(
        errorMessage(error, "Couldn't add the repositories. Try again.")
      );
      setAdding(false);
    }
  }, [addRepositories, onClose, selected]);

  const renderList = () => {
    if (available.isPending) {
      return <ListSkeleton />;
    }
    if (available.isError) {
      return (
        <EmptyState
          description={errorMessage(
            available.error,
            "Couldn't load your GitHub repositories."
          )}
          icon={AlertCircleIcon}
          title="Couldn't reach GitHub"
          tone="error"
        >
          <Button onClick={retry} size="sm" variant="secondary">
            Try again
          </Button>
        </EmptyState>
      );
    }
    if (groups.length === 0) {
      return (
        <EmptyState
          description="Connect a GitHub account to pick repositories."
          icon={Search01Icon}
          title="No GitHub accounts"
        />
      );
    }
    return groups.map(({ account, repos }) => (
      <AccountGroup
        account={account}
        key={account.installationId}
        onToggle={toggle}
        repos={repos}
        selected={selected}
      />
    ));
  };

  const count = selected.size;
  return (
    <>
      <DialogHeader className="px-4 pt-3.5 text-left">
        <DialogTitle className="flex items-center gap-2">
          <IntegrationIcon name="github" size={16} />
          Add repositories
        </DialogTitle>
        <DialogDescription>
          Pick the repositories agents can check out, test and open pull
          requests against.
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
        <div className="relative">
          <Icon
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label="Filter repositories"
            className="pl-[30px]"
            onChange={onQuery}
            placeholder="Filter repositories"
            type="search"
            value={query}
          />
        </div>
        {renderList()}
        {accounts && accounts.length > 0 ? (
          <ManageLinks accounts={accounts} />
        ) : null}
      </div>
      <DialogFooter className="border-t px-4 py-3 sm:items-center">
        <Button
          className="sm:mr-auto"
          disabled={connecting}
          onClick={onConnectAnother}
          variant="ghost"
        >
          {connecting ? <Spinner /> : null}
          Connect another account
        </Button>
        <Button onClick={onClose} variant="secondary">
          Cancel
        </Button>
        <Button disabled={count === 0 || adding} onClick={add}>
          {adding ? <Spinner /> : null}
          {adding ? "Adding…" : addLabel(count)}
        </Button>
      </DialogFooter>
    </>
  );
};

interface AddRepositoriesDialogProps extends Omit<PickerProps, "onClose"> {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Picks repositories the Handoff GitHub App can see (DESIGN.md 5.15). */
export const AddRepositoriesDialog = ({
  open,
  onOpenChange,
  onConnectAnother,
  connecting,
}: AddRepositoriesDialogProps) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="gap-0 p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92vh] max-sm:max-w-full max-sm:rounded-t-[14px] max-sm:rounded-b-none">
        <RepoPicker
          connecting={connecting}
          onClose={close}
          onConnectAnother={onConnectAnother}
        />
      </DialogContent>
    </Dialog>
  );
};
