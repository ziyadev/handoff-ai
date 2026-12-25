import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  Calendar03Icon,
  Cancel01Icon,
  Folder01Icon,
  GitBranchIcon,
  LinkSquare02Icon,
  SourceCodeIcon,
  SquareLock01Icon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import { useMutation } from "convex/react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { SheetSection, Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  RepoName,
  RepoTile,
  VisibilityBadge,
} from "#/components/repositories/repo-parts.tsx";
import { RepoSandbox } from "#/components/repositories/repo-sandbox.tsx";
import { RepoSecrets } from "#/components/repositories/repo-secrets.tsx";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { Repository, SandboxSize } from "#/lib/repositories.ts";
import {
  errorMessage,
  formatAgo,
  formatDate,
  sandboxSizeInfo,
  sandboxSizes,
} from "#/lib/repositories.ts";
import { useAgentRoles } from "#/lib/team.ts";
import type { AgentRoleView } from "#/lib/team-types.ts";

const isSandboxSize = (value: string): value is SandboxSize =>
  (sandboxSizes as readonly string[]).includes(value);

/** Empty or whitespace-only commands are stored as null. */
const commandOrNull = (value: string) => {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

/** §5.2 field: label, control, hint. */
const Field = ({
  label,
  htmlFor,
  hint,
  children,
}: {
  children: ReactNode;
  hint?: ReactNode;
  htmlFor: string;
  label: string;
}) => (
  <div className="flex flex-col gap-1.5">
    <label className="text-sm font-medium" htmlFor={htmlFor}>
      {label}
    </label>
    {children}
    {hint ? <p className="text-fg-3 text-xs">{hint}</p> : null}
  </div>
);

/** §5.16 property row. */
const Property = ({
  icon,
  label,
  children,
}: {
  children: ReactNode;
  icon: AppIcon;
  label: string;
}) => (
  <>
    <dt className="text-fg-2 flex h-7.5 items-center gap-[7px]">
      <Icon className="text-fg-4 size-3.5" icon={icon} />
      {label}
    </dt>
    <dd className="flex min-w-0 items-center">{children}</dd>
  </>
);

const Details = ({ repo }: { repo: Repository }) => (
  <SheetSection title="Details">
    <dl className="grid grid-cols-[124px_1fr] gap-y-0.5 text-sm">
      {repo.localPath === null ? null : (
        <Property icon={Folder01Icon} label="Folder">
          <code className="truncate font-mono text-xs" title={repo.localPath}>
            {repo.localPath}
          </code>
        </Property>
      )}
      <Property icon={GitBranchIcon} label="Default branch">
        <code className="truncate font-mono text-xs">{repo.defaultBranch}</code>
      </Property>
      {repo.kind === "local" ? null : (
        <>
          <Property icon={ViewIcon} label="Visibility">
            {repo.private ? "Private" : "Public"}
          </Property>
          <Property icon={SourceCodeIcon} label="Language">
            {repo.language ?? <span className="text-fg-3">Not detected</span>}
          </Property>
        </>
      )}
      <Property icon={Calendar03Icon} label="Added">
        {formatDate(repo.addedAt)}
      </Property>
    </dl>
  </SheetSection>
);

interface SetupDraft {
  install: string;
  roleIds: readonly Id<"agentRoles">[];
  size: SandboxSize;
  test: string;
}

const draftOf = (repo: Repository): SetupDraft => ({
  install: repo.installCommand ?? "",
  test: repo.testCommand ?? "",
  size: repo.sandboxSize,
  roleIds: repo.allowedRoleIds,
});

/** Role ids that still exist (archived roles are dropped), sorted. */
const liveRoleIds = (
  ids: readonly Id<"agentRoles">[],
  roles: readonly AgentRoleView[]
) => {
  const live = new Set(roles.map((role) => role._id));
  return ids.filter((roleId) => live.has(roleId)).sort();
};

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

const isDirty = (
  draft: SetupDraft,
  repo: Repository,
  roles: readonly AgentRoleView[]
) =>
  commandOrNull(draft.install) !== repo.installCommand ||
  commandOrNull(draft.test) !== repo.testCommand ||
  draft.size !== repo.sandboxSize ||
  !sameIds(
    liveRoleIds(draft.roleIds, roles),
    liveRoleIds(repo.allowedRoleIds, roles)
  );

const RoleRow = ({
  role,
  checked,
  disabled,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  onToggle: (roleId: Id<"agentRoles">, on: boolean) => void;
  role: AgentRoleView;
}) => {
  const id = useId();
  const change = useCallback(
    (on: boolean) => onToggle(role._id, on),
    [onToggle, role._id]
  );
  return (
    <li className="border-divider flex items-center gap-3 border-t px-3.5 py-2.5 first:border-t-0">
      <RoleAvatar role={role} size={28} />
      <div className="min-w-0 flex-1">
        <label className="text-sm font-medium" htmlFor={id}>
          {role.name}
        </label>
        {role.purpose ? (
          <p className="text-fg-2 truncate text-xs">{role.purpose}</p>
        ) : null}
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        id={id}
        onCheckedChange={change}
      />
    </li>
  );
};

const RolesSkeleton = () => (
  <div className="flex h-12 items-center gap-3 rounded-xl border px-3.5">
    <Skeleton className="size-7 rounded-md" />
    <Skeleton className="rounded-pill h-3.5 w-32" />
  </div>
);

const AllowedRoles = ({
  draft,
  roles,
  rolesPending,
  canManage,
  onToggle,
}: {
  canManage: boolean;
  draft: SetupDraft;
  onToggle: (roleId: Id<"agentRoles">, on: boolean) => void;
  roles: readonly AgentRoleView[];
  rolesPending: boolean;
}) => {
  const selected = new Set(liveRoleIds(draft.roleIds, roles));
  const meta =
    selected.size === 0 ? "Any role" : `${selected.size} of ${roles.length}`;
  const renderList = () => {
    if (rolesPending) {
      return <RolesSkeleton />;
    }
    if (roles.length === 0) {
      return (
        <p className="text-fg-3 rounded-xl border border-dashed px-3.5 py-3 text-sm">
          No agent roles yet. Any role you create can work here.
        </p>
      );
    }
    return (
      <ul className="overflow-hidden rounded-xl border">
        {roles.map((role) => (
          <RoleRow
            checked={selected.has(role._id)}
            disabled={!canManage}
            key={role._id}
            onToggle={onToggle}
            role={role}
          />
        ))}
      </ul>
    );
  };
  return (
    <SheetSection meta={meta} title="Allowed roles">
      <p className="text-fg-2 mb-3 text-sm">
        {selected.size === 0
          ? "Any agent role can work here. Turn on roles to limit it to those."
          : "Only these agent roles can work here. Turn them all off to allow any role."}
      </p>
      {renderList()}
    </SheetSection>
  );
};

const SetupForm = ({
  repo,
  formId,
  canManage,
  onDirtyChange,
  onPendingChange,
}: {
  canManage: boolean;
  formId: string;
  onDirtyChange: (dirty: boolean) => void;
  onPendingChange: (pending: boolean) => void;
  repo: Repository;
}) => {
  const id = useId();
  const updateSettings = useMutation(api.repositories.updateSettings);
  const { roles, isPending: rolesPending } = useAgentRoles();
  const [draft, setDraft] = useState<SetupDraft>(() => draftOf(repo));

  const patch = (next: Partial<SetupDraft>) => {
    const merged = { ...draft, ...next };
    setDraft(merged);
    onDirtyChange(isDirty(merged, repo, roles));
  };
  const onInstall = (event: ChangeEvent<HTMLInputElement>) =>
    patch({ install: event.target.value });
  const onTest = (event: ChangeEvent<HTMLInputElement>) =>
    patch({ test: event.target.value });
  const onSize = (value: string) => {
    if (isSandboxSize(value)) {
      patch({ size: value });
    }
  };
  const onToggleRole = (roleId: Id<"agentRoles">, on: boolean) => {
    const rest = draft.roleIds.filter((item) => item !== roleId);
    patch({ roleIds: on ? [...rest, roleId] : rest });
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canManage) {
      return;
    }
    onPendingChange(true);
    try {
      await updateSettings({
        repositoryId: repo._id,
        installCommand: commandOrNull(draft.install),
        testCommand: commandOrNull(draft.test),
        sandboxSize: draft.size,
        allowedRoleIds: liveRoleIds(draft.roleIds, roles),
      });
      onDirtyChange(false);
      toast.success(`Saved ${repo.fullName}`);
    } catch (error) {
      toast.error(errorMessage(error, "Couldn't save the setup. Try again."));
    } finally {
      onPendingChange(false);
    }
  };

  return (
    <form className="flex flex-col" id={formId} onSubmit={submit}>
      <SheetSection title={IS_DESKTOP ? "Setup" : "Sandbox setup"}>
        <p className="text-fg-2 mb-3 text-sm">
          {IS_DESKTOP
            ? "Agents run the install command when they start on their copy of this folder, and the test command before they report a fix."
            : "Agents run the install command when their sandbox clones this repository, and the test command before they report a fix."}
        </p>
        <div className="flex flex-col gap-3">
          <Field htmlFor={`${id}-install`} label="Install command">
            <Input
              className="font-mono text-sm"
              disabled={!canManage}
              id={`${id}-install`}
              onChange={onInstall}
              placeholder="bun install"
              spellCheck={false}
              value={draft.install}
            />
          </Field>
          <Field htmlFor={`${id}-test`} label="Test command">
            <Input
              className="font-mono text-sm"
              disabled={!canManage}
              id={`${id}-test`}
              onChange={onTest}
              placeholder="bun test"
              spellCheck={false}
              value={draft.test}
            />
          </Field>
          {/* Agents run on this computer: there is no machine size to pick. */}
          {IS_DESKTOP ? null : (
            <Field
              hint={sandboxSizeInfo[draft.size].description}
              htmlFor={`${id}-size`}
              label="Sandbox size"
            >
              <Select
                disabled={!canManage}
                onValueChange={onSize}
                value={draft.size}
              >
                <SelectTrigger
                  className="w-auto min-w-[180px] self-start"
                  id={`${id}-size`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {sandboxSizes.map((size) => (
                    <SelectItem key={size} value={size}>
                      {sandboxSizeInfo[size].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {canManage ? null : (
            <p className="text-fg-3 flex items-center gap-1.5 text-xs">
              <Icon className="size-3" icon={SquareLock01Icon} />
              Only members who can manage MCPs and repositories can change the
              setup.
            </p>
          )}
        </div>
      </SheetSection>
      <AllowedRoles
        canManage={canManage}
        draft={draft}
        onToggle={onToggleRole}
        roles={roles}
        rolesPending={rolesPending}
      />
    </form>
  );
};

const DangerZone = ({
  repo,
  onRemoved,
}: {
  onRemoved: () => void;
  repo: Repository;
}) => {
  const remove = useMutation(api.repositories.remove);
  const local = repo.kind === "local";
  const confirm = useCallback(async () => {
    try {
      await remove({ repositoryId: repo._id });
      toast.success(`Removed ${repo.fullName}`);
      onRemoved();
      return true;
    } catch (error) {
      toast.error(
        errorMessage(error, "Couldn't remove the repository. Try again.")
      );
      return false;
    }
  }, [onRemoved, remove, repo]);
  return (
    <SheetSection className="text-red" title="Danger zone">
      <div className="text-foreground flex flex-wrap items-center gap-3 rounded-xl border px-3.5 py-3">
        <div className="min-w-0 flex-1 basis-[240px]">
          <p className="text-sm font-medium">Remove from workspace</p>
          <p className="text-fg-2 text-xs">
            {local
              ? "Agents can no longer work here. Handoff forgets the folder; its files and branches stay as they are, and you can add it again later."
              : "Agents can no longer work here. The repository stays on GitHub and you can add it again later."}
          </p>
        </div>
        <ConfirmAction
          confirmLabel="Remove"
          description={
            local
              ? `Agents can no longer work on ${repo.fullName}, and its sandbox setup is deleted. Nothing in ${repo.localPath ?? "the folder"} is deleted.`
              : `Agents can no longer check out ${repo.fullName}, and its sandbox setup is deleted. The repository itself stays on GitHub.`
          }
          onConfirm={confirm}
          title={`Remove ${repo.fullName}?`}
          triggerLabel="Remove from workspace"
        />
      </div>
    </SheetSection>
  );
};

const RepoDetail = ({
  repo,
  canManage,
  runtimeConfigured,
  dirty,
  formId,
  onClose,
  onDirtyChange,
  onPendingChange,
}: {
  canManage: boolean;
  dirty: boolean;
  formId: string;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onPendingChange: (pending: boolean) => void;
  repo: Repository;
  runtimeConfigured: boolean;
}) => (
  <>
    <header className="flex items-start gap-3.5">
      <RepoTile local={repo.kind === "local"} size={48} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xl leading-[1.3] font-semibold tracking-[-0.018em]">
          {repo.kind === "local" ? (
            repo.name
          ) : (
            <RepoName name={repo.name} owner={repo.owner} />
          )}
        </p>
        <div className="text-fg-3 mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          {repo.kind === "local" ? (
            <span className="truncate font-mono">{repo.localPath}</span>
          ) : (
            <VisibilityBadge isPrivate={repo.private} />
          )}
          {repo.pushedAt ? (
            <span>Updated {formatAgo(repo.pushedAt)}</span>
          ) : null}
        </div>
      </div>
    </header>
    {repo.description ? (
      <p className="text-fg-2 mt-3.5 text-base leading-[1.55]">
        {repo.description}
      </p>
    ) : null}
    <Details repo={repo} />
    <RepoSandbox
      canManage={canManage}
      hasUnsavedChanges={dirty}
      repo={repo}
      runtimeConfigured={runtimeConfigured}
    />
    <SetupForm
      canManage={canManage}
      formId={formId}
      onDirtyChange={onDirtyChange}
      onPendingChange={onPendingChange}
      repo={repo}
    />
    <RepoSecrets canManage={canManage} repo={repo} />
    {canManage ? <DangerZone onRemoved={onClose} repo={repo} /> : null}
  </>
);

interface RepoSheetProps {
  canManage: boolean;
  onClose: () => void;
  repo: Repository | undefined;
  runtimeConfigured: boolean;
}

/** `?repo=<id>` drawer for one saved repository (DESIGN.md 5.16). */
export const RepoSheet = ({
  repo,
  canManage,
  runtimeConfigured,
  onClose,
}: RepoSheetProps) => {
  const formId = useId();
  // Keep the last repo on screen while the sheet animates closed.
  const [shown, setShown] = useState(repo);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  if (repo && repo !== shown) {
    if (repo._id !== shown?._id) {
      setDirty(false);
    }
    setShown(repo);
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
    <Sheet onOpenChange={onOpenChange} open={repo !== undefined}>
      <SheetContent
        className="ease-drawer shadow-pop w-full gap-0 p-0 outline-none data-[state=closed]:duration-200 data-[state=open]:duration-[340ms] max-sm:border-l-0 sm:w-[min(620px,100vw)] sm:max-w-none"
        overlayClassName="bg-transparent"
        showCloseButton={false}
      >
        <div className="flex h-(--topbar-h) shrink-0 items-center gap-1 border-b pr-2.5 pl-4">
          <nav
            aria-label="Breadcrumb"
            className="text-fg-2 flex min-w-0 flex-1 items-center gap-1.5 text-sm"
          >
            <SheetClose className="hover:text-foreground shrink-0 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
              Repositories
            </SheetClose>
            <span aria-hidden="true" className="text-fg-4">
              /
            </span>
            <SheetTitle className="text-foreground truncate text-sm font-medium">
              {shown?.fullName ?? ""}
            </SheetTitle>
          </nav>
          <SheetDescription className="sr-only">
            Details, sandbox status, setup, allowed roles, secrets and removal
            for this repository.
          </SheetDescription>
          {shown && shown.kind !== "local" ? (
            <Button asChild size="sm" variant="ghost">
              <a href={shown.htmlUrl} rel="noopener noreferrer" target="_blank">
                <Icon icon={LinkSquare02Icon} />
                <span className="max-sm:sr-only">Open on GitHub</span>
              </a>
            </Button>
          ) : null}
          <SheetClose asChild>
            <Button aria-label="Close" size="icon-sm" variant="ghost">
              <Icon icon={Cancel01Icon} />
            </Button>
          </SheetClose>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8 max-sm:px-4">
          {shown ? (
            <RepoDetail
              canManage={canManage}
              dirty={dirty}
              formId={formId}
              key={shown._id}
              onClose={onClose}
              onDirtyChange={setDirty}
              onPendingChange={setSaving}
              repo={shown}
              runtimeConfigured={runtimeConfigured}
            />
          ) : null}
        </div>
        {canManage ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3">
            <SheetClose asChild>
              <Button variant="secondary">Close</Button>
            </SheetClose>
            <Button disabled={!dirty || saving} form={formId} type="submit">
              {saving ? <Spinner /> : null}
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
};
