import { cn } from "cn";
import { SearchIcon, XIcon } from "lucide-react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { lazy, Suspense, useCallback, useState } from "react";
import { Input } from "#/components/ui/input.tsx";
import { useMounted } from "#/components/workspace/code-theme.tsx";
import type { RepoTreeProps } from "#/components/workspace/files/repo-tree.tsx";

// Left pane of the Files tab: a filter field over the repo tree. The tree
// module (and @pierre/trees with it) loads lazily on the client only; a
// shimmer stands in during SSR, hydration and the chunk fetch.

const RepoTree = lazy(
  () => import("#/components/workspace/files/repo-tree.tsx")
);

const SKELETON_ROWS = [
  { width: "w-1/2", indent: 0 },
  { width: "w-2/5", indent: 12 },
  { width: "w-3/5", indent: 24 },
  { width: "w-1/2", indent: 24 },
  { width: "w-2/5", indent: 12 },
  { width: "w-1/3", indent: 0 },
  { width: "w-2/5", indent: 0 },
];

const TreeSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col gap-[15px] px-4 py-3">
    {SKELETON_ROWS.map((row, index) => (
      <div
        className={cn(
          "bg-surface-3 rounded-pill h-2.5 motion-safe:animate-pulse",
          row.width
        )}
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholder rows
        key={index}
        style={{ marginLeft: row.indent }}
      />
    ))}
  </div>
);

const FilterField = ({
  onChange,
  value,
}: {
  onChange: (value: string) => void;
  value: string;
}) => {
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
    [onChange]
  );
  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape" && value) {
        event.preventDefault();
        event.stopPropagation();
        onChange("");
      }
    },
    [onChange, value]
  );
  const clear = useCallback(() => onChange(""), [onChange]);
  return (
    <div className="relative flex-1">
      <SearchIcon
        aria-hidden="true"
        className="text-fg-4 pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2"
        strokeWidth={1.8}
      />
      <Input
        aria-label="Filter files"
        autoComplete="off"
        className="bg-sunken h-6.5 pr-7 pl-[26px] text-sm [&::-webkit-search-cancel-button]:hidden"
        onChange={change}
        onKeyDown={keyDown}
        placeholder="Filter files"
        spellCheck={false}
        type="search"
        value={value}
      />
      {value ? (
        <button
          aria-label="Clear filter"
          className="text-fg-3 hover:text-foreground hover:bg-surface-3 absolute top-1/2 right-1 grid size-[18px] -translate-y-1/2 place-items-center rounded-xs"
          onClick={clear}
          type="button"
        >
          <XIcon className="size-3" strokeWidth={1.8} />
        </button>
      ) : null}
    </div>
  );
};

type TreePaneProps = Omit<RepoTreeProps, "filter" | "onMatchCount"> & {
  className?: string;
  /** Remounts the tree (its model reads options once), e.g. per session. */
  treeKey: string;
};

export const TreePane = ({ className, treeKey, ...tree }: TreePaneProps) => {
  const mounted = useMounted();
  const [filter, setFilter] = useState("");
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const query = filter.trim();
  return (
    <aside
      aria-label="Files"
      className={cn("flex min-h-0 shrink-0 flex-col", className)}
    >
      <div className="flex h-9 shrink-0 items-center border-b px-2">
        <FilterField onChange={setFilter} value={filter} />
      </div>
      <div className="relative min-h-0 flex-1">
        {mounted ? (
          <Suspense fallback={<TreeSkeleton />}>
            <RepoTree
              {...tree}
              filter={filter}
              key={treeKey}
              onMatchCount={setMatchCount}
            />
          </Suspense>
        ) : (
          <TreeSkeleton />
        )}
        {query && matchCount === 0 ? (
          <p
            className="text-fg-3 bg-background absolute inset-x-0 top-0 px-4 py-6 text-center text-sm"
            role="status"
          >
            No files match “{query}”.
          </p>
        ) : null}
      </div>
    </aside>
  );
};
