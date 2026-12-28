import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { PresentedFile } from "@handoff/backend/convex/presentedFileModel";
import {
  AlertCircleIcon,
  FileSearchIcon,
  Search01Icon,
  SearchRemoveIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import type { FunctionReturnType } from "convex/server";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { WorkerAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { useHasArtifacts } from "#/components/artifacts/artifact-results.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { FileGlyph } from "#/components/files/file-glyph.tsx";
import { useFileOpener } from "#/components/files/file-opener.ts";
import { FilesScope } from "#/components/files/files-scope.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { CHECK_CONNECTION_AND_RELOAD, IS_DESKTOP } from "#/lib/desktop.ts";
import { formatFileSize, kindLabel } from "#/lib/presented-files.ts";
import { useNow } from "#/lib/signals.ts";
import { useOrchestrators } from "#/lib/team.ts";
import { formatAgoAt, threadParam } from "#/lib/threads.ts";

// Tasks > Results: everything agents made (the files they presented in their
// replies: drafts, reports, videos, images), newest first, across tasks.
// A row opens the file in the viewer (←/→ through the list); its task is one
// click away. Filter by team or by words in the name, task or agent.

export const resultsQuery = convexQuery(api.presentedFiles.results, {});

type Result = FunctionReturnType<typeof api.presentedFiles.results>[number];

const ALL_TEAMS = "all";
const WORD_GAP = /\s+/u;
const NO_RESULTS: readonly Result[] = [];

const matches = (result: Result, words: readonly string[]): boolean => {
  const text =
    `${result.file.name} ${result.thread.title} ${result.thread.key} ${result.agent?.name ?? ""}`.toLowerCase();
  return words.every((word) => text.includes(word));
};

const ResultRow = ({ now, result }: { now: number; result: Result }) => {
  const opener = useFileOpener();
  const { file, agent, thread } = result;
  const open = useCallback(() => opener?.open(file), [file, opener]);
  const size = file.kind === "folder" ? null : formatFileSize(file.size);
  return (
    <li className="hover:bg-surface-2 group/row flex min-w-0 items-center gap-3 rounded-lg px-2.5 py-2 transition-colors">
      <button
        aria-label={`Open ${file.name}`}
        className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2"
        onClick={open}
        type="button"
      >
        <FileGlyph kind={file.kind} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{file.name}</span>
          <span className="text-fg-3 truncate text-xs">
            {kindLabel(file.kind)}
            {size ? ` · ${size}` : ""}
            {file.ephemeral ? " · may be gone" : ""}
          </span>
        </span>
      </button>
      <span className="flex w-[30%] min-w-0 items-center gap-1.5 max-md:hidden">
        {agent ? (
          <>
            <WorkerAvatar name={agent.name} size={18} />
            <span className="text-fg-2 truncate text-sm">{agent.name}</span>
          </>
        ) : (
          <span className="text-fg-3 text-sm">—</span>
        )}
      </span>
      <ThreadLink
        className="text-fg-2 hover:text-foreground focus-visible:ring-ring w-[30%] min-w-0 truncate rounded-sm text-sm outline-none focus-visible:ring-2 max-sm:hidden"
        threadId={threadParam(thread.key)}
      >
        {thread.title}
      </ThreadLink>
      <span className="text-fg-3 w-16 shrink-0 text-right text-xs tabular-nums">
        {formatAgoAt(result.at, now)}
      </span>
    </li>
  );
};

const ResultsSkeleton = () => (
  <div aria-busy="true" className="flex flex-col gap-2 py-2">
    <span className="sr-only">Loading</span>
    {["a", "b", "c", "d"].map((key) => (
      <div className="flex items-center gap-3 px-2.5" key={key}>
        <Skeleton className="size-8 rounded-md" />
        <Skeleton className="h-4 w-1/3" />
      </div>
    ))}
  </div>
);

const TeamFilter = ({
  onChange,
  teams,
  value,
}: {
  onChange: (value: string) => void;
  teams: readonly { _id: string; name: string }[];
  value: string;
}) => {
  const picked = teams.find((team) => team._id === value);
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger aria-label="Filter by team" size="sm">
        <SelectValue>{picked ? picked.name : "All teams"}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_TEAMS}>All teams</SelectItem>
        {teams.map((team) => (
          <SelectItem key={team._id} value={team._id}>
            {team.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

export const ResultsView = () => {
  const now = useNow();
  const hasArtifacts = useHasArtifacts();
  const { data, isError } = useQuery(resultsQuery);
  const { orchestrators } = useOrchestrators();
  const [query, setQuery] = useState("");
  const [team, setTeam] = useState(ALL_TEAMS);
  const results = data ?? NO_RESULTS;
  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const clear = useCallback(() => {
    setQuery("");
    setTeam(ALL_TEAMS);
  }, []);
  const teams = useMemo(
    () =>
      orchestrators.filter((item) =>
        results.some((result) => result.agent?.teamId === item._id)
      ),
    [orchestrators, results]
  );
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(WORD_GAP).filter(Boolean);
    return results.filter(
      (result) =>
        (team === ALL_TEAMS || result.agent?.teamId === team) &&
        matches(result, words)
    );
  }, [query, results, team]);
  const files = useMemo<PresentedFile[]>(
    () => shown.map((result) => result.file),
    [shown]
  );

  if (isError) {
    return (
      <EmptyState
        description={CHECK_CONNECTION_AND_RELOAD}
        icon={AlertCircleIcon}
        title="Couldn't load results"
        tone="error"
      />
    );
  }
  if (data === undefined) {
    return <ResultsSkeleton />;
  }
  if (results.length === 0) {
    // Things made in Handoff show above (artifact-results.tsx): no "nothing yet".
    if (hasArtifacts) {
      return null;
    }
    return (
      <EmptyState
        description={
          IS_DESKTOP
            ? "When an agent makes something (a draft, a report, a video, an image), it shows up here with the task it was for."
            : "Files agents make show up here in the desktop app."
        }
        icon={FileSearchIcon}
        title="Nothing made yet"
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 max-sm:basis-full sm:max-w-[320px]">
          <Icon
            aria-hidden="true"
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label="Search results"
            className="h-6.5 pl-[30px] text-sm"
            onChange={onQuery}
            placeholder="Search by name, task or agent"
            type="search"
            value={query}
          />
        </div>
        {teams.length > 1 ? (
          <TeamFilter onChange={setTeam} teams={teams} value={team} />
        ) : null}
        <span className="text-fg-3 ml-auto text-xs tabular-nums">
          {shown.length === results.length
            ? `${results.length} ${results.length === 1 ? "file" : "files"}`
            : `${shown.length} of ${results.length}`}
        </span>
      </div>
      {shown.length === 0 ? (
        <EmptyState
          description="No results match these filters."
          icon={SearchRemoveIcon}
          title="Nothing here"
        >
          <Button onClick={clear} size="sm" variant="secondary">
            Clear filters
          </Button>
        </EmptyState>
      ) : (
        <FilesScope files={files}>
          <ul aria-label="Results" className="flex flex-col">
            {shown.map((result) => (
              <ResultRow
                key={`${result.thread._id}:${result.file.path}`}
                now={now}
                result={result}
              />
            ))}
          </ul>
        </FilesScope>
      )}
    </div>
  );
};
