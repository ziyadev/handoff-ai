import { api } from "@handoff/backend/convex/_generated/api";
import {
  Add01Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Search01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useAction } from "convex/react";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { NewSkillDialog } from "#/components/skills/new-skill-dialog.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { SkillOwner } from "#/lib/skills.ts";
import {
  installedSkillsQuery,
  ownerTarget,
  skillErrorMessage,
  skillForParam,
  useSkillCatalog,
  useSkillDescriptions,
} from "#/lib/skills.ts";

// "Add skill" on an agent: a popover that adds a skill to THIS agent in one
// click. The workspace's own skills come first, then skills.sh (search, or
// popular ones). No "Add to…" list, no Save step; it's in the agent's
// What changed feed with Undo. "Write a new skill" opens the skill writer.

interface PickRow {
  description: string;
  /** Already on this agent. */
  has: boolean;
  id: string;
  installs: number;
  name: string;
}

const PickItem = ({
  adding,
  onAdd,
  row,
}: {
  adding: boolean;
  onAdd: (row: PickRow) => void;
  row: PickRow;
}) => {
  const add = useCallback(() => onAdd(row), [onAdd, row]);
  return (
    <li className="hover:bg-surface-2 flex items-center gap-2.5 rounded-md px-2 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{row.name}</span>
        <span className="text-fg-3 block truncate text-xs">
          {row.description || "No description"}
        </span>
      </span>
      {row.has ? (
        <span className="text-fg-3 inline-flex shrink-0 items-center gap-1 text-xs">
          <Icon className="text-green size-3.5" icon={CheckmarkCircle02Icon} />
          Added
        </span>
      ) : (
        <Button
          aria-label={`Add ${row.name}`}
          disabled={adding}
          onClick={add}
          size="sm"
          type="button"
          variant="secondary"
        >
          {adding ? "Adding…" : "Add"}
        </Button>
      )}
    </li>
  );
};

const GroupLabel = ({ children }: { children: string }) => (
  <p className="text-fg-3 px-2 pt-2 pb-1 text-xs font-medium">{children}</p>
);

const MAX_ROWS = 8;

const matches = (text: string, query: string): boolean =>
  query.length === 0 || text.toLowerCase().includes(query.toLowerCase());

const PickerBody = ({
  agentName,
  onWrite,
  owner,
}: {
  agentName?: string;
  onWrite: () => void;
  owner: SkillOwner;
}) => {
  const target = ownerTarget(owner);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const addSkill = useAction(api.agentFiles.addSkill);
  const { data: installed } = useQuery(installedSkillsQuery);
  const catalog = useSkillCatalog("popular", query);
  const describe = useSkillDescriptions(
    (catalog.data ?? []).slice(0, MAX_ROWS).map((skill) => skill.id)
  );
  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
    []
  );
  const trimmed = query.trim();
  const workspace = useMemo<PickRow[]>(
    () =>
      (installed ?? [])
        .filter((skill) =>
          matches(`${skill.name} ${skill.description}`, trimmed)
        )
        .map((skill) => ({
          id: skill.skillId,
          name: skill.name,
          description: skill.description,
          installs: skill.installs,
          has: skill.targets.some(
            (item) => item.kind === target.kind && item.id === target.id
          ),
        }))
        .sort((a, b) => Number(a.has) - Number(b.has))
        .slice(0, MAX_ROWS),
    [installed, target.id, target.kind, trimmed]
  );
  const known = new Set((installed ?? []).map((skill) => skill.skillId));
  const fromCatalog: PickRow[] = (catalog.data ?? [])
    .filter((skill) => !known.has(skill.id))
    .slice(0, MAX_ROWS)
    .map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: describe(skill.id) ?? "",
      installs: skill.installs,
      has: false,
    }));
  const add = useCallback(
    async (row: PickRow) => {
      setAdding(row.id);
      try {
        await addSkill({
          ...target,
          skill: row.id,
          name: row.name,
          installs: row.installs,
        });
        toast.success(
          agentName ? `Added ${row.name} to ${agentName}` : `Added ${row.name}`
        );
      } catch (error) {
        toast.error(skillErrorMessage(error, `Couldn't add ${row.name}.`));
      } finally {
        setAdding(null);
      }
    },
    [addSkill, agentName, target]
  );
  return (
    <div className="flex flex-col">
      <div className="relative p-1">
        <Icon
          aria-hidden="true"
          className="text-fg-4 absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2"
          icon={Search01Icon}
        />
        <Input
          aria-label="Search skills"
          autoFocus
          className="pl-[30px]"
          onChange={onQuery}
          placeholder="Search skills"
          type="search"
          value={query}
        />
      </div>
      {workspace.length > 0 ? (
        <>
          <GroupLabel>In your workspace</GroupLabel>
          <ul>
            {workspace.map((row) => (
              <PickItem
                adding={adding === row.id}
                key={row.id}
                onAdd={add}
                row={row}
              />
            ))}
          </ul>
        </>
      ) : null}
      <GroupLabel>
        {trimmed.length >= 2 ? "From skills.sh" : "Popular on skills.sh"}
      </GroupLabel>
      {catalog.isPending ? (
        <div className="flex flex-col gap-1.5 px-2 pb-2">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : null}
      {catalog.error ? (
        <p className="text-fg-3 px-2 pb-2 text-xs">
          {skillErrorMessage(catalog.error, "skills.sh didn't answer.")}
        </p>
      ) : null}
      {catalog.data && fromCatalog.length === 0 ? (
        <p className="text-fg-3 px-2 pb-2 text-xs">No other skills found.</p>
      ) : null}
      <ul>
        {fromCatalog.map((row) => (
          <PickItem
            adding={adding === row.id}
            key={row.id}
            onAdd={add}
            row={row}
          />
        ))}
      </ul>
      <div className="border-divider mt-1 flex items-center gap-1 border-t px-1 pt-1">
        <Button onClick={onWrite} size="sm" type="button" variant="ghost">
          <Icon icon={SparklesIcon} />
          Write a new skill
        </Button>
        <span className="flex-1" />
        <Button asChild size="sm" variant="ghost">
          <Link search={{ for: skillForParam(owner) }} to="/skills">
            Browse all
            <Icon icon={ArrowRight01Icon} />
          </Link>
        </Button>
      </div>
    </div>
  );
};

/**
 * The "Add skill" button and its popover, for one agent. Pass `agentName`
 * for the confirmation toast.
 */
export const SkillPicker = (
  props: SkillOwner & {
    agentName?: string;
    /** The "Add skill" button's look (default outline). */
    variant?: "ghost" | "outline";
  }
) => {
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const write = useCallback(() => {
    setOpen(false);
    setWriting(true);
  }, []);
  return (
    <>
      <Popover onOpenChange={setOpen} open={open}>
        <PopoverTrigger asChild>
          <Button size="sm" type="button" variant={props.variant ?? "outline"}>
            <Icon icon={Add01Icon} />
            Add skill
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[360px]">
          {open ? (
            <PickerBody
              agentName={props.agentName}
              onWrite={write}
              owner={props}
            />
          ) : null}
        </PopoverContent>
      </Popover>
      <NewSkillDialog onOpenChange={setWriting} open={writing} owner={props} />
    </>
  );
};
