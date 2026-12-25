import {
  Add01Icon,
  AiMagicIcon,
  AlertCircleIcon,
  Archive02Icon,
  ArrowRight01Icon,
  Brain02Icon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
  Search01Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useDeferredValue, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { Markdown } from "#/components/markdown.tsx";
import { MemoryEditorDialog } from "#/components/orchestrator/memory-editor-dialog.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { RELOAD_TO_RETRY } from "#/lib/desktop.ts";
import type {
  MemoryEntry,
  MemoryKind,
  Reflection,
} from "#/lib/orchestrator-memory.ts";
import {
  MEMORY_KIND_LABELS,
  MEMORY_KIND_PLURALS,
  memoryListQuery,
  reflectionsQuery,
  useArchiveMemory,
  useImproveNow,
  useRestoreMemory,
  useSetMemoryPinned,
} from "#/lib/orchestrator-memory.ts";
import { useNow } from "#/lib/signals.ts";
import { toastTeamError } from "#/lib/team.ts";
import type { OrchestratorView } from "#/lib/team-types.ts";
import { formatAgoAt, threadParam } from "#/lib/threads.ts";

// The orchestrator page's Memory tab: the facts, lessons and skills it keeps
// (shared ones and its own), searchable and filterable by kind, with pin,
// edit, archive and restore for people who manage the team, an "Improve now"
// button that asks it to reflect on its recent threads, and the latest
// reflections with what each one changed.

type KindFilter = "all" | MemoryKind;
type ShowFilter = "active" | "archived";

const KIND_FILTERS: KindFilter[] = ["all", "fact", "lesson", "skill"];

const KIND_BADGE: Record<MemoryKind, "default" | "blue" | "amber"> = {
  fact: "default",
  lesson: "amber",
  skill: "blue",
};

const AUTHOR_LABEL: Record<MemoryEntry["author"], string> = {
  member: "Added by a member",
  orchestrator: "Saved during a thread",
  reflection: "Learned from a finished thread",
};

const OUTCOME_LABEL: Record<Reflection["outcome"], string> = {
  error: "Failed",
  nothing: "Nothing new",
  ok: "Updated memory",
  pending: "Reflecting…",
  skipped: "Skipped",
};

const OP_LABEL: Record<Reflection["changes"][number]["op"], string> = {
  add: "Added",
  archive: "Archived",
  update: "Refined",
};

type Orchestrator = Pick<OrchestratorView, "_id" | "isLead" | "name" | "slug">;

// ---- Row ---------------------------------------------------------------------------------

const RowMeta = ({ entry, now }: { entry: MemoryEntry; now: number }) => (
  <div className="text-fg-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
    <span>{AUTHOR_LABEL[entry.author]}</span>
    {entry.sourceThreadKey ? (
      <span className="font-mono text-[12px]">{entry.sourceThreadKey}</span>
    ) : null}
    <span>{entry.orchestratorSlug ? "Only this orchestrator" : "Shared"}</span>
    {entry.kind === "skill" ? (
      <span className="tabular-nums">
        Used {entry.useCount} {entry.useCount === 1 ? "time" : "times"}
      </span>
    ) : null}
    <span>Updated {formatAgoAt(entry.updatedAt, now)}</span>
  </div>
);

const RowAction = ({
  icon,
  label,
  onClick,
}: {
  icon: typeof PinIcon;
  label: string;
  onClick: () => void;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        onClick={onClick}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={icon} />
      </Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

interface RowProps {
  canManage: boolean;
  entry: MemoryEntry;
  now: number;
  onEdit: (entry: MemoryEntry) => void;
}

const useRowActions = (entry: MemoryEntry) => {
  const setPinned = useSetMemoryPinned();
  const archive = useArchiveMemory();
  const restore = useRestoreMemory();
  const label = MEMORY_KIND_LABELS[entry.kind];
  const run = useCallback(
    async (work: () => Promise<unknown>, done: string, failed: string) => {
      try {
        await work();
        toast.success(done);
      } catch (error) {
        toastTeamError(error, failed);
      }
    },
    []
  );
  return {
    togglePin: () =>
      run(
        () => setPinned({ id: entry._id, pinned: !entry.pinned }),
        entry.pinned ? `${label} unpinned` : `${label} pinned`,
        "Couldn't change the pin."
      ),
    archive: () =>
      run(
        () => archive({ id: entry._id }),
        `${label} archived`,
        "Couldn't archive this entry."
      ),
    restore: () =>
      run(
        () => restore({ id: entry._id }),
        `${label} restored`,
        "Couldn't restore this entry."
      ),
  };
};

const RowActions = ({ canManage, entry, onEdit }: Omit<RowProps, "now">) => {
  const actions = useRowActions(entry);
  const edit = useCallback(() => onEdit(entry), [entry, onEdit]);
  if (!canManage) {
    return null;
  }
  if (entry.archived) {
    return (
      <RowAction icon={Undo02Icon} label="Restore" onClick={actions.restore} />
    );
  }
  return (
    <>
      <RowAction
        icon={entry.pinned ? PinOffIcon : PinIcon}
        label={entry.pinned ? "Unpin" : "Pin (always in the prompt)"}
        onClick={actions.togglePin}
      />
      <RowAction icon={PencilEdit02Icon} label="Edit" onClick={edit} />
      <RowAction
        icon={Archive02Icon}
        label="Archive"
        onClick={actions.archive}
      />
    </>
  );
};

const MemoryRow = ({ canManage, entry, now, onEdit }: RowProps) => {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const isSkill = entry.kind === "skill";
  return (
    <li className="group border-divider flex flex-col gap-1.5 border-t px-3.5 py-2.5 first:border-t-0">
      <div className="flex items-start gap-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <Badge variant={KIND_BADGE[entry.kind]}>
              {MEMORY_KIND_LABELS[entry.kind]}
            </Badge>
            {entry.pinned ? (
              <Icon
                aria-label="Pinned"
                className="text-fg-3 size-3.5 shrink-0"
                icon={PinIcon}
              />
            ) : null}
            <span className="truncate text-base font-[450]">{entry.title}</span>
            {isSkill ? (
              <span className="text-fg-3 hidden font-mono text-[12px] sm:inline">
                {entry.key}
              </span>
            ) : null}
          </div>
          {isSkill && entry.whenToUse ? (
            <p className="text-fg-2 text-sm">
              <span className="text-fg-3">When: </span>
              {entry.whenToUse}
            </p>
          ) : null}
          {isSkill ? null : (
            <p className="text-fg-2 line-clamp-3 text-sm whitespace-pre-line">
              {entry.body}
            </p>
          )}
          <RowMeta entry={entry} now={now} />
        </div>
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100">
          <RowActions canManage={canManage} entry={entry} onEdit={onEdit} />
        </div>
      </div>
      {isSkill ? (
        <div className="flex flex-col gap-1.5">
          <button
            aria-expanded={open}
            className="text-fg-2 hover:text-foreground inline-flex w-fit items-center gap-1 text-xs font-medium"
            onClick={toggle}
            type="button"
          >
            <Icon
              className={cn(
                "size-3 transition-transform duration-140",
                open && "rotate-90"
              )}
              icon={ArrowRight01Icon}
            />
            {open ? "Hide steps" : "Show steps"}
          </button>
          {open ? (
            <div className="bg-sunken rounded-lg border p-3 text-sm">
              <Markdown text={entry.body} />
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
};

// ---- Lists and states --------------------------------------------------------------------

const ListSkeleton = () => (
  <div className="flex flex-col rounded-xl border">
    {["a", "b", "c"].map((key) => (
      <div
        className="border-divider flex flex-col gap-2 border-t px-3.5 py-3 first:border-t-0"
        key={key}
      >
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    ))}
  </div>
);

const emptyCopy = (
  kind: KindFilter,
  show: ShowFilter,
  search: string,
  name: string
) => {
  if (search.trim()) {
    return {
      title: "Nothing matches",
      description: "Try other words, or clear the search.",
    };
  }
  if (show === "archived") {
    return {
      title: "Nothing archived",
      description: "Archived entries stay here and can be restored.",
    };
  }
  const what =
    kind === "all" ? "memory" : MEMORY_KIND_PLURALS[kind].toLowerCase();
  return {
    title: `No ${what} yet`,
    description: `${name} saves facts, lessons and skills as it works, and after each finished thread when learning is on. You can add them too.`,
  };
};

interface MemoryListProps {
  canManage: boolean;
  kind: KindFilter;
  onEdit: (entry: MemoryEntry) => void;
  orchestrator: Orchestrator;
  search: string;
  show: ShowFilter;
}

const MemoryList = ({
  canManage,
  kind,
  onEdit,
  orchestrator,
  search,
  show,
}: MemoryListProps) => {
  const now = useNow();
  const { data, isError } = useQuery(
    memoryListQuery(orchestrator._id, {
      kind: kind === "all" ? undefined : kind,
      search,
      archived: show === "archived",
    })
  );
  if (isError) {
    return (
      <EmptyState
        description={`Something went wrong reading this orchestrator's memory. ${RELOAD_TO_RETRY}`}
        icon={AlertCircleIcon}
        title="Couldn't load memory"
        tone="error"
      />
    );
  }
  if (data === undefined) {
    return <ListSkeleton />;
  }
  if (data.length === 0) {
    const copy = emptyCopy(kind, show, search, orchestrator.name);
    return (
      <EmptyState
        description={copy.description}
        icon={Brain02Icon}
        title={copy.title}
      />
    );
  }
  return (
    <ul className="flex flex-col rounded-xl border">
      {data.map((entry) => (
        <MemoryRow
          canManage={canManage}
          entry={entry}
          key={entry._id}
          now={now}
          onEdit={onEdit}
        />
      ))}
    </ul>
  );
};

// ---- Reflections ---------------------------------------------------------------------------

const outcomeBadge = (outcome: Reflection["outcome"]) => {
  if (outcome === "ok") {
    return "green" as const;
  }
  if (outcome === "error") {
    return "red" as const;
  }
  return "default" as const;
};

const ReflectionItem = ({
  now,
  reflection,
}: {
  now: number;
  reflection: Reflection;
}) => {
  const source =
    reflection.trigger === "improve" ? "Improve now" : "Finished thread";
  return (
    <li className="border-divider flex flex-col gap-1 border-t px-3.5 py-2.5 first:border-t-0">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={outcomeBadge(reflection.outcome)}>
          {OUTCOME_LABEL[reflection.outcome]}
        </Badge>
        <span className="text-fg-2">{source}</span>
        {reflection.threadKey ? (
          <Link
            className="text-fg-3 font-mono text-[12px] hover:underline"
            params={{ threadId: threadParam(reflection.threadKey) }}
            to="/threads/$threadId"
          >
            {reflection.threadKey}
          </Link>
        ) : null}
        <span className="text-fg-3 ml-auto text-xs">
          {formatAgoAt(reflection.at, now)}
        </span>
      </div>
      {reflection.changes.length > 0 ? (
        <ul className="text-fg-2 flex flex-col gap-0.5 text-sm">
          {reflection.changes.map((change) => (
            <li key={`${change.op}:${change.kind}:${change.title}`}>
              {OP_LABEL[change.op]}{" "}
              {MEMORY_KIND_LABELS[change.kind].toLowerCase()}{" "}
              <span className="text-foreground font-medium">
                {change.title}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {reflection.note ? (
        <p className="text-fg-3 text-xs">{reflection.note}</p>
      ) : null}
    </li>
  );
};

const Reflections = ({ orchestrator }: { orchestrator: Orchestrator }) => {
  const now = useNow();
  const { data } = useQuery(reflectionsQuery(orchestrator._id));
  if (!data || data.length === 0) {
    return null;
  }
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-base font-semibold">Recent reflections</h3>
      <ul className="flex flex-col rounded-xl border">
        {data.map((reflection) => (
          <ReflectionItem
            key={reflection._id}
            now={now}
            reflection={reflection}
          />
        ))}
      </ul>
    </section>
  );
};

// ---- Page ----------------------------------------------------------------------------------

const ImproveButton = ({ orchestrator }: { orchestrator: Orchestrator }) => {
  const improve = useImproveNow();
  const [pending, setPending] = useState(false);
  const onClick = useCallback(async () => {
    setPending(true);
    try {
      await improve({ orchestratorId: orchestrator._id });
      toast.success(
        `${orchestrator.name} is reviewing its recent threads. Changes show up below.`
      );
    } catch (error) {
      toastTeamError(error, "Couldn't start a reflection.");
    } finally {
      setPending(false);
    }
  }, [improve, orchestrator._id, orchestrator.name]);
  return (
    <Button disabled={pending} onClick={onClick} variant="secondary">
      <Icon icon={AiMagicIcon} />
      {pending ? "Starting…" : "Improve now"}
    </Button>
  );
};

interface OrchestratorMemoryProps {
  canManage: boolean;
  orchestrator: Orchestrator;
}

export const OrchestratorMemory = ({
  canManage,
  orchestrator,
}: OrchestratorMemoryProps) => {
  const [kind, setKind] = useState<KindFilter>("all");
  const [show, setShow] = useState<ShowFilter>("active");
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query);
  const [editing, setEditing] = useState<MemoryEntry | undefined>();
  const [editorOpen, setEditorOpen] = useState(false);

  const onKind = useCallback((value: string) => {
    if (value) {
      setKind(value as KindFilter);
    }
  }, []);
  const onShow = useCallback((value: string) => {
    if (value) {
      setShow(value as ShowFilter);
    }
  }, []);
  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const onEdit = useCallback((entry: MemoryEntry) => {
    setEditing(entry);
    setEditorOpen(true);
  }, []);
  const onAdd = useCallback(() => {
    setEditing(undefined);
    setEditorOpen(true);
  }, []);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label="Kind"
          onValueChange={onKind}
          type="single"
          value={kind}
        >
          {KIND_FILTERS.map((item) => (
            <ToggleGroupItem key={item} value={item}>
              {item === "all" ? "All" : MEMORY_KIND_PLURALS[item]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup
          aria-label="Show"
          onValueChange={onShow}
          type="single"
          value={show}
        >
          <ToggleGroupItem value="active">Active</ToggleGroupItem>
          <ToggleGroupItem value="archived">Archived</ToggleGroupItem>
        </ToggleGroup>
        <div className="relative min-w-0 flex-1 basis-[200px] sm:max-w-[280px]">
          <Icon
            aria-hidden="true"
            className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            icon={Search01Icon}
          />
          <Input
            aria-label="Search memory"
            className="pl-[30px]"
            onChange={onQuery}
            placeholder="Search memory"
            value={query}
          />
        </div>
        {canManage ? (
          <div className="ml-auto flex items-center gap-1.5">
            <ImproveButton orchestrator={orchestrator} />
            <Button onClick={onAdd}>
              <Icon icon={Add01Icon} />
              Add
            </Button>
          </div>
        ) : null}
      </div>
      <MemoryList
        canManage={canManage}
        kind={kind}
        onEdit={onEdit}
        orchestrator={orchestrator}
        search={search}
        show={show}
      />
      <Reflections orchestrator={orchestrator} />
      {canManage ? (
        <MemoryEditorDialog
          entry={editing}
          onOpenChange={setEditorOpen}
          open={editorOpen}
          orchestratorId={orchestrator._id}
          orchestratorName={orchestrator.name}
        />
      ) : null}
    </div>
  );
};
