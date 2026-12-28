import { api } from "@handoff/backend/convex/_generated/api";
import {
  Add01Icon,
  Alert02Icon,
  Cancel01Icon,
  File01Icon,
  GithubIcon,
  LinkSquare02Icon,
  WifiDisconnected01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { ReactNode } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { TeamAvatar } from "#/components/agent-roles/role-parts.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { Markdown } from "#/components/markdown.tsx";
import { InstallCount, SkillTile } from "#/components/skills/skill-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { CatalogSkill, InstalledSkill } from "#/lib/skills.ts";
import {
  githubUrl,
  installedSkillsQuery,
  isCustomSkill,
  isOfflineError,
  savedSummary,
  skillErrorMessage,
  skillErrorTitle,
  skillsShUrl,
  targetKey,
  targetsFromKeys,
  useSkillPreview,
} from "#/lib/skills.ts";
import {
  useAgentRoles,
  useCanManageTeam,
  useOrchestrators,
} from "#/lib/team.ts";
import type { AgentRoleView, OrchestratorView } from "#/lib/team-types.ts";

// A skill's detail drawer (DESIGN.md 5.16): its SKILL.md rendered, its
// files, where it comes from, and "Add to…" (roles and orchestrators,
// `agent:manage`).

const KB = 1000;

const sizeLabel = (bytes: number) =>
  bytes < KB ? `${bytes} B` : `${Math.round(bytes / KB)} KB`;

interface PickerRowProps {
  avatar: ReactNode;
  checked: boolean;
  hint?: string;
  label: string;
  onToggle: (key: string, next: boolean) => void;
  rowKey: string;
}

const PickerRow = ({
  avatar,
  checked,
  hint,
  label,
  onToggle,
  rowKey,
}: PickerRowProps) => {
  const id = useId();
  const toggle = useCallback(
    (next: boolean | "indeterminate") => onToggle(rowKey, next === true),
    [onToggle, rowKey]
  );
  return (
    <div className="hover:bg-surface-2 flex items-center gap-2.5 rounded-md px-2 py-1.5">
      <Checkbox checked={checked} id={id} onCheckedChange={toggle} />
      {avatar}
      <label className="min-w-0 flex-1 cursor-pointer" htmlFor={id}>
        <span className="block truncate text-sm font-medium">{label}</span>
        {hint ? (
          <span className="text-fg-3 block truncate text-xs">{hint}</span>
        ) : null}
      </label>
    </div>
  );
};

interface AddToPickerProps {
  installed: InstalledSkill | undefined;
  skill: CatalogSkill;
}

/** "Add to…": which roles and orchestrators have the skill. */
const AddToPicker = ({ skill, installed }: AddToPickerProps) => {
  const { roles } = useAgentRoles();
  const { orchestrators } = useOrchestrators();
  const setTargets = useAction(api.skills.setTargets);
  const current = useMemo(
    () => new Set((installed?.targets ?? []).map(targetKey)),
    [installed]
  );
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(current);
  const [saving, setSaving] = useState(false);
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        setPicked(new Set(current));
      }
      setOpen(next);
    },
    [current]
  );
  const onToggle = useCallback((key: string, next: boolean) => {
    setPicked((before) => {
      const after = new Set(before);
      if (next) {
        after.add(key);
      } else {
        after.delete(key);
      }
      return after;
    });
  }, []);
  const nameOf = useCallback(
    (key: string) => {
      const [kind, id] = key.split(":");
      return kind === "role"
        ? (roles.find((role) => role._id === id)?.name ?? "a role")
        : (orchestrators.find((item) => item._id === id)?.name ??
            "an orchestrator");
    },
    [roles, orchestrators]
  );
  const save = useCallback(async () => {
    setSaving(true);
    try {
      await setTargets({
        skillId: skill.id,
        name: skill.name,
        installs: skill.installs,
        targets: targetsFromKeys(picked),
      });
      const added = [...picked].filter((key) => !current.has(key));
      const removed = [...current].filter((key) => !picked.has(key));
      toast.success(savedSummary(added.map(nameOf), removed.length));
      setOpen(false);
    } catch (error) {
      toast.error(skillErrorMessage(error, "Couldn't save the skill."));
    } finally {
      setSaving(false);
    }
  }, [current, nameOf, picked, setTargets, skill]);
  const changed =
    picked.size !== current.size ||
    [...picked].some((key) => !current.has(key));
  const ordered = [...orchestrators].sort(
    (a, b) => Number(b.isLead) - Number(a.isLead)
  );

  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <PopoverTrigger asChild>
        <Button>
          <Icon icon={Add01Icon} />
          {current.size > 0 ? `On ${current.size}` : "Add to…"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-0">
        <div className="max-h-[360px] overflow-y-auto p-1.5">
          <p className="text-fg-3 px-2 pt-1.5 pb-1 text-xs font-semibold tracking-[0.06em] uppercase">
            Orchestrators
          </p>
          {ordered.map((item: OrchestratorView) => (
            <PickerRow
              avatar={<TeamAvatar orchestrator={item} size={22} />}
              checked={picked.has(`orchestrator:${item._id}`)}
              hint={item.isLead ? "Loads it with skill_use" : undefined}
              key={item._id}
              label={item.name}
              onToggle={onToggle}
              rowKey={`orchestrator:${item._id}`}
            />
          ))}
          <p className="text-fg-3 px-2 pt-2.5 pb-1 text-xs font-semibold tracking-[0.06em] uppercase">
            Agent roles
          </p>
          {roles.map((role: AgentRoleView) => (
            <PickerRow
              avatar={<RoleAvatar role={role} size="sm" />}
              checked={picked.has(`role:${role._id}`)}
              hint={role.purpose || undefined}
              key={role._id}
              label={role.name}
              onToggle={onToggle}
              rowKey={`role:${role._id}`}
            />
          ))}
        </div>
        <div className="flex items-center gap-2 border-t px-3 py-2.5">
          <span className="text-fg-3 text-xs">
            {picked.size === 0 ? "On no agents" : `${picked.size} selected`}
          </span>
          <Button
            className="ml-auto"
            disabled={!changed || saving}
            onClick={save}
            size="sm"
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};

const PreviewSkeleton = () => (
  <div aria-busy="true" className="mt-6 flex flex-col gap-2.5">
    <span className="sr-only">Loading SKILL.md</span>
    <Skeleton className="rounded-pill h-4 w-1/3" />
    <Skeleton className="rounded-pill h-3 w-full" />
    <Skeleton className="rounded-pill h-3 w-5/6" />
    <Skeleton className="rounded-pill h-3 w-4/6" />
    <Skeleton className="rounded-pill mt-3 h-4 w-1/4" />
    <Skeleton className="rounded-pill h-3 w-full" />
  </div>
);

const SkillPreview = ({ skillId }: { skillId: string }) => {
  const { data, error, isPending, refetch } = useSkillPreview(skillId);
  const retry = useCallback(() => refetch(), [refetch]);
  if (isPending) {
    return <PreviewSkeleton />;
  }
  if (error || !data) {
    return (
      <EmptyState
        description={skillErrorMessage(
          error,
          "skills.sh didn't send this skill's files."
        )}
        icon={isOfflineError(error) ? WifiDisconnected01Icon : Alert02Icon}
        title={skillErrorTitle(error, "Couldn't load it")}
        tone="error"
      >
        <Button onClick={retry} size="sm" variant="secondary">
          Try again
        </Button>
      </EmptyState>
    );
  }
  return (
    <>
      {data.description ? (
        <SheetDescription className="text-fg-2 mt-3.5 text-base leading-[1.55]">
          {data.description}
        </SheetDescription>
      ) : null}
      <section className="mt-[26px]">
        <h3 className="mb-2 text-base font-semibold">SKILL.md</h3>
        <div className="bg-background rounded-lg border px-4 py-3.5">
          <Markdown className="text-base leading-[1.6]" text={data.body} />
        </div>
      </section>
      <section className="mt-[26px]">
        <div className="mb-2 flex items-center gap-2">
          <h3 className="text-base font-semibold">Files</h3>
          <span className="text-fg-3 text-xs tabular-nums">
            {data.files.length} · {sizeLabel(data.totalBytes)}
          </span>
        </div>
        <ul className="rounded-lg border">
          {data.files.slice(0, 50).map((file) => (
            <li
              className="border-divider flex items-center gap-2 border-t px-3 py-1.5 text-sm first:border-t-0"
              key={file.path}
            >
              <Icon className="text-fg-4 size-3.5" icon={File01Icon} />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {file.path}
              </span>
              <span className="text-fg-3 text-xs tabular-nums">
                {sizeLabel(file.bytes)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
};

const SkillDetail = ({ skill }: { skill: CatalogSkill }) => {
  const canManage = useCanManageTeam();
  const { data: installedList } = useQuery(installedSkillsQuery);
  const installed = installedList?.find((item) => item.skillId === skill.id);
  const custom = isCustomSkill(skill.id);
  return (
    <>
      <div className="flex h-(--topbar-h) shrink-0 items-center gap-1 border-b pr-2.5 pl-4">
        <nav
          aria-label="Breadcrumb"
          className="text-fg-2 flex min-w-0 flex-1 items-center gap-1.5 text-sm"
        >
          <SheetClose className="hover:text-foreground shrink-0 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
            Skills
          </SheetClose>
          <span aria-hidden="true" className="text-fg-4">
            /
          </span>
          <span className="text-foreground truncate font-medium">
            {skill.name}
          </span>
        </nav>
        {custom ? null : (
          <Button asChild size="icon-sm" variant="ghost">
            <a
              aria-label="Open on skills.sh (new tab)"
              href={skillsShUrl(skill.id)}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Icon icon={LinkSquare02Icon} />
            </a>
          </Button>
        )}
        <SheetClose asChild>
          <Button aria-label="Close" size="icon-sm" variant="ghost">
            <Icon icon={Cancel01Icon} />
          </Button>
        </SheetClose>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8 max-sm:px-4">
        <header className="animate-rise-in">
          <div className="flex items-start gap-3.5">
            <SkillTile name={skill.name} size={44} />
            <div className="min-w-0 flex-1">
              <SheetTitle className="truncate text-xl leading-[1.3] font-semibold tracking-[-0.018em]">
                {skill.name}
              </SheetTitle>
              <div className="text-fg-2 mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
                {custom ? (
                  <span className="text-fg-3 text-xs">
                    Written in this workspace
                  </span>
                ) : (
                  <a
                    className="hover:text-foreground inline-flex items-center gap-1 font-mono text-xs underline-offset-3 hover:underline"
                    href={githubUrl(skill.source)}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <Icon className="size-3.5" icon={GithubIcon} />
                    {skill.source}
                  </a>
                )}
                {skill.installs > 0 ? (
                  <InstallCount count={skill.installs} />
                ) : null}
              </div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {canManage ? (
              <AddToPicker installed={installed} skill={skill} />
            ) : (
              <p className="text-fg-3 text-sm">
                Ask a workspace admin to add skills to agents.
              </p>
            )}
            {custom ? null : (
              <span className="text-fg-3 text-xs">
                Community skill from skills.sh. Review its instructions before
                you add it.
              </span>
            )}
          </div>
        </header>
        <SkillPreview skillId={skill.id} />
      </div>
    </>
  );
};

interface SkillSheetProps {
  onClose: () => void;
  /** The open skill; undefined closes the sheet. */
  skill: CatalogSkill | undefined;
}

/** Right-side detail drawer (DESIGN.md 5.16), full-screen below 640px. */
export const SkillSheet = ({ skill, onClose }: SkillSheetProps) => {
  // Keep the last skill while the drawer animates closed.
  const [shown, setShown] = useState(skill);
  if (skill && skill.id !== shown?.id) {
    setShown(skill);
  }
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onClose();
      }
    },
    [onClose]
  );
  return (
    <Sheet onOpenChange={onOpenChange} open={Boolean(skill)}>
      <SheetContent
        className="ease-drawer w-full gap-0 p-0 shadow-[-18px_0_40px_-24px_rgba(0,0,0,.25)] outline-none data-[state=closed]:duration-200 data-[state=open]:duration-[340ms] max-sm:border-l-0 sm:w-[min(620px,100vw)] sm:max-w-none"
        overlayClassName="bg-transparent"
        showCloseButton={false}
      >
        {shown ? <SkillDetail key={shown.id} skill={shown} /> : null}
      </SheetContent>
    </Sheet>
  );
};
