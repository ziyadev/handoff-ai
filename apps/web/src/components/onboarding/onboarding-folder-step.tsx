import { api } from "@handoff/backend/convex/_generated/api";
import {
  CheckmarkCircle02Icon,
  Folder01Icon,
  FolderAddIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useAction } from "convex/react";
import type { ChangeEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  folderName,
  useAddLocalFolder,
  useBrowseFolder,
} from "#/lib/local-folders.ts";

/** A folder added to Handoff during onboarding. */
export interface AddedFolder {
  name: string;
  path: string;
}

interface FoundFolder {
  git: boolean;
  name: string;
  path: string;
}

const SEARCH_DELAY_MS = 280;

type Search =
  | { kind: "idle" }
  | { kind: "searching" }
  | { folders: FoundFolder[]; kind: "found" }
  | { kind: "error"; message: string };

/** Finds folders by name as they type (`onboarding.findFolders`). */
const useFolderSearch = (query: string): Search => {
  const findFolders = useAction(api.onboarding.findFolders);
  const [search, setSearch] = useState<Search>({ kind: "idle" });
  const latest = useRef(0);
  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setSearch({ kind: "idle" });
      return;
    }
    setSearch({ kind: "searching" });
    const ticket = latest.current + 1;
    latest.current = ticket;
    const timer = setTimeout(async () => {
      try {
        const result = await findFolders({ query: text });
        if (latest.current !== ticket) {
          return;
        }
        setSearch(
          result.ok
            ? { kind: "found", folders: result.folders }
            : { kind: "error", message: result.message }
        );
      } catch {
        if (latest.current === ticket) {
          setSearch({
            kind: "error",
            message: "Couldn't look for folders. Try Browse… instead.",
          });
        }
      }
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [findFolders, query]);
  return search;
};

const FolderRow = ({
  added,
  folder,
  index,
  onAdd,
  pending,
}: {
  added: boolean;
  folder: FoundFolder;
  index: number;
  onAdd: (folder: FoundFolder) => void;
  pending: boolean;
}) => {
  const add = useCallback(() => onAdd(folder), [folder, onAdd]);
  return (
    <li className="ob-reveal" style={{ animationDelay: `${index * 40}ms` }}>
      <button
        aria-label={`Add ${folder.name}`}
        aria-pressed={added}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors",
          added ? "bg-brand-soft" : "hover:bg-surface-2"
        )}
        disabled={pending}
        onClick={add}
        type="button"
      >
        <Icon
          className={cn("size-4 shrink-0", added ? "text-brand" : "text-fg-3")}
          icon={added ? CheckmarkCircle02Icon : Folder01Icon}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {folder.name}
          </span>
          <span className="text-fg-3 block truncate font-mono text-xs">
            {folder.path}
          </span>
        </span>
        {folder.git ? (
          <span className="text-fg-3 rounded-pill text-2xs shrink-0 border px-1.5">
            git
          </span>
        ) : null}
      </button>
    </li>
  );
};

const SearchResults = ({
  added,
  onAdd,
  pending,
  search,
}: {
  added: AddedFolder | null;
  onAdd: (folder: FoundFolder) => void;
  pending: boolean;
  search: Search;
}) => {
  if (search.kind === "idle") {
    return null;
  }
  if (search.kind === "searching") {
    return (
      <p className="text-fg-3 flex items-center gap-2 px-2 py-1.5 text-sm">
        <Spinner /> Looking on this computer…
      </p>
    );
  }
  if (search.kind === "error") {
    return <p className="text-red px-2 py-1.5 text-sm">{search.message}</p>;
  }
  if (search.folders.length === 0) {
    return (
      <p className="text-fg-3 px-2 py-1.5 text-sm">
        No folder with that name. Try another name, or Browse….
      </p>
    );
  }
  return (
    <ul aria-label="Folders found" className="flex flex-col">
      {search.folders.map((folder, index) => (
        <FolderRow
          added={added?.path === folder.path}
          folder={folder}
          index={index}
          key={folder.path}
          onAdd={onAdd}
          pending={pending}
        />
      ))}
    </ul>
  );
};

interface FolderStepProps {
  added: AddedFolder | null;
  onAdded: (folder: AddedFolder) => void;
}

/** "Add your first folder": find one by name, or Browse…. Skippable. */
export const FolderStepBody = ({ added, onAdded }: FolderStepProps) => {
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const search = useFolderSearch(query);
  const { add, pending } = useAddLocalFolder(setError);
  const picker = useBrowseFolder();
  const [browsing, setBrowsing] = useState(false);

  const addPath = useCallback(
    async (path: string, name: string) => {
      setError(null);
      const result = await add(path);
      if (!result) {
        return;
      }
      if (!result.ok) {
        setError(result.message);
        return;
      }
      onAdded({ name, path });
    },
    [add, onAdded]
  );
  const addFound = useCallback(
    (folder: FoundFolder) => addPath(folder.path, folder.name),
    [addPath]
  );
  const browse = useCallback(async () => {
    setBrowsing(true);
    try {
      const picked = await picker.browse("Choose a project folder");
      if ("path" in picked) {
        await addPath(picked.path, folderName(picked.path));
      } else if ("error" in picked) {
        setError(picked.error);
      }
    } finally {
      setBrowsing(false);
    }
  }, [addPath, picker]);
  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );

  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex gap-2"
        data-ob-item=""
        style={{ "--ob-i": 2 } as React.CSSProperties}
      >
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Find a folder by name</span>
          <Icon
            className="text-fg-3 pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            autoComplete="off"
            autoFocus
            className="h-9 pl-8"
            onChange={onQuery}
            placeholder="Find a folder by name"
            spellCheck={false}
            value={query}
          />
        </label>
        {picker.available ? (
          <Button
            className="h-9"
            disabled={browsing || pending}
            onClick={browse}
            type="button"
            variant="secondary"
          >
            {browsing ? <Spinner /> : <Icon icon={FolderAddIcon} />}
            Browse…
          </Button>
        ) : null}
      </div>
      <div data-ob-item="" style={{ "--ob-i": 3 } as React.CSSProperties}>
        <SearchResults
          added={added}
          onAdd={addFound}
          pending={pending}
          search={search}
        />
        {pending ? (
          <p className="text-fg-3 flex items-center gap-2 px-2 py-1.5 text-sm">
            <Spinner /> Adding…
          </p>
        ) : null}
        {error ? <p className="text-red px-2 py-1.5 text-sm">{error}</p> : null}
        {added && search.kind === "idle" ? (
          <p className="ob-reveal bg-brand-soft flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm">
            <Icon className="text-brand size-4" icon={CheckmarkCircle02Icon} />
            <span className="min-w-0 truncate">
              <span className="font-medium">{added.name}</span> is ready for
              your agents
            </span>
          </p>
        ) : null}
      </div>
    </div>
  );
};
