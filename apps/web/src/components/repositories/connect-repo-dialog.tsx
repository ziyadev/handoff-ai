import { cn } from "cn";
import { CheckIcon, LockIcon, SearchIcon } from "lucide-react";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { RepoName } from "#/components/repositories/repo-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Input } from "#/components/ui/input.tsx";
import type { GithubRepo } from "#/lib/mock-repositories.ts";

const RepoOption = ({
  repo,
  selected,
  onToggle,
}: {
  onToggle: (name: string) => void;
  repo: GithubRepo;
  selected: boolean;
}) => {
  const toggle = useCallback(() => onToggle(repo.name), [onToggle, repo]);
  return (
    <li className="border-divider border-t first:border-t-0">
      <button
        aria-pressed={selected}
        className={cn(
          "focus-visible:bg-surface-2 flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors outline-none",
          selected ? "bg-brand-soft" : "hover:bg-surface-2"
        )}
        onClick={toggle}
        type="button"
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid size-[15px] shrink-0 place-items-center rounded-sm border-[1.5px]",
            selected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border-strong"
          )}
        >
          {selected ? <CheckIcon className="size-2.5" strokeWidth={3} /> : null}
        </span>
        <span className="min-w-0 flex-1 truncate text-base font-[450]">
          <RepoName name={repo.name} />
        </span>
        <span className="text-fg-3 shrink-0 text-xs">
          {repo.language} · {repo.updated}
        </span>
      </button>
    </li>
  );
};

interface ConnectRepoDialogProps {
  available: GithubRepo[];
  onConnect: (names: string[]) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** MOCK: pick repos the Handoff GitHub App can already see. */
export const ConnectRepoDialog = ({
  available,
  open,
  onOpenChange,
  onConnect,
}: ConnectRepoDialogProps) => {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const toggle = useCallback(
    (name: string) =>
      setSelected((current) =>
        current.includes(name)
          ? current.filter((item) => item !== name)
          : [...current, name]
      ),
    []
  );
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return available.filter((repo) => repo.name.toLowerCase().includes(needle));
  }, [available, query]);
  const connect = useCallback(() => {
    onConnect(selected);
    setSelected([]);
    setQuery("");
  }, [onConnect, selected]);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const count = selected.length;
  const connectLabel =
    count > 1 ? `Connect ${count} repositories` : "Connect repository";

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:rounded-b-none">
        <DialogHeader className="px-4 pt-3.5 text-left">
          <DialogTitle className="flex items-center gap-2">
            <IntegrationIcon name="github" size={16} />
            Connect repository
          </DialogTitle>
          <DialogDescription>
            Repositories the Handoff GitHub app can access in the acme
            organization.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2.5 overflow-y-auto px-4">
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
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
          <ul className="overflow-hidden rounded-xl border">
            {visible.map((repo) => (
              <RepoOption
                key={repo.name}
                onToggle={toggle}
                repo={repo}
                selected={selected.includes(repo.name)}
              />
            ))}
            {visible.length === 0 ? (
              <li className="text-fg-3 px-3 py-3 text-sm">
                No repositories match.
              </li>
            ) : null}
          </ul>
          <p className="text-fg-3 flex items-center gap-1.5 text-xs">
            <LockIcon aria-hidden="true" className="size-3" />
            Missing one? Grant access in the GitHub app settings.
          </p>
        </div>
        <DialogFooter className="border-t px-4 py-3">
          <Button onClick={close} variant="secondary">
            Cancel
          </Button>
          <Button disabled={count === 0} onClick={connect}>
            {connectLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
