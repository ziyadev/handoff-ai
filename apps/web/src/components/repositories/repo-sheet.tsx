import { cn } from "cn";
import {
  KeyRoundIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import {
  EditSheet,
  FormField,
  SheetForm,
  ToggleRow,
} from "#/components/agent-roles/edit-sheet.tsx";
import { RoleAvatar } from "#/components/agent-roles/role-parts.tsx";
import { SheetSection } from "#/components/harnesses/harness-ui.tsx";
import {
  RepoName,
  RepoTile,
  SetupStatusBadge,
} from "#/components/repositories/repo-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { agentRoles } from "#/lib/mock-agent-roles.ts";
import type {
  RepoSecret,
  Repository,
  SandboxSize,
} from "#/lib/mock-repositories.ts";
import { sandboxSizeInfo, sandboxSizes } from "#/lib/mock-repositories.ts";

const SECRET_NAME = /^[A-Z][A-Z0-9_]*$/u;
const HINT_LENGTH = 4;

const SizeOption = ({
  size,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  name: string;
  onSelect: (size: SandboxSize) => void;
  size: SandboxSize;
}) => {
  const select = useCallback(() => onSelect(size), [onSelect, size]);
  const info = sandboxSizeInfo[size];
  return (
    <label
      className={cn(
        "flex cursor-pointer flex-col gap-0.5 rounded-lg border px-2.5 py-2 transition-colors",
        "has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:bg-surface-2 hover:border-border-strong"
      )}
    >
      <input
        checked={checked}
        className="sr-only"
        name={name}
        onChange={select}
        type="radio"
        value={size}
      />
      <span className="text-sm font-medium">{info.label}</span>
      <span className="text-fg-2 text-xs tabular-nums">{info.spec}</span>
    </label>
  );
};

const SecretRow = ({
  secret,
  onRemove,
}: {
  onRemove: (name: string) => void;
  secret: RepoSecret;
}) => {
  const remove = useCallback(() => onRemove(secret.name), [onRemove, secret]);
  return (
    <li className="border-divider flex items-center gap-2.5 border-t py-2 pr-1.5 pl-3.5 first:border-t-0">
      <KeyRoundIcon
        aria-hidden="true"
        className="text-fg-4 size-3.5 shrink-0"
      />
      <code className="min-w-0 flex-1 truncate font-mono text-xs">
        {secret.name}
      </code>
      <span className="text-fg-3 font-mono text-xs max-sm:hidden">
        ••••••••{secret.hint}
      </span>
      <span className="text-fg-3 w-[52px] text-right text-xs tabular-nums">
        {secret.updated}
      </span>
      <Button
        aria-label={`Remove ${secret.name}`}
        onClick={remove}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <Trash2Icon />
      </Button>
    </li>
  );
};

const AddSecret = ({ onAdd }: { onAdd: (secret: RepoSecret) => void }) => {
  const id = useId();
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const onName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      setName(event.target.value.toUpperCase()),
    []
  );
  const onValue = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setValue(event.target.value),
    []
  );
  const add = useCallback(() => {
    if (!(SECRET_NAME.test(name) && value)) {
      toast.error("Use an UPPER_SNAKE_CASE name and a value");
      return;
    }
    onAdd({ name, hint: value.slice(-HINT_LENGTH), updated: "Just now" });
    setName("");
    setValue("");
  }, [name, onAdd, value]);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Input
        aria-label="Secret name"
        className="h-6.5 min-w-0 flex-1 basis-[160px] font-mono text-xs"
        id={`${id}-name`}
        onChange={onName}
        placeholder="SECRET_NAME"
        value={name}
      />
      <Input
        aria-label="Secret value"
        autoComplete="off"
        className="h-6.5 min-w-0 flex-1 basis-[160px] font-mono text-xs"
        onChange={onValue}
        placeholder="Value"
        type="password"
        value={value}
      />
      <Button onClick={add} size="sm" type="button" variant="secondary">
        <PlusIcon />
        Add secret
      </Button>
    </div>
  );
};

const RepoForm = ({
  draft,
  update,
}: {
  draft: Repository;
  update: (patch: Partial<Repository>) => void;
}) => {
  const id = useId();
  const setCommand =
    (key: "installCommand" | "testCommand") =>
    (event: ChangeEvent<HTMLInputElement>) =>
      update({ [key]: event.target.value });
  const setSize = useCallback(
    (sandboxSize: SandboxSize) => update({ sandboxSize }),
    [update]
  );
  const removeSecret = useCallback(
    (name: string) =>
      update({
        secrets: draft.secrets.filter((secret) => secret.name !== name),
      }),
    [draft.secrets, update]
  );
  const addSecret = useCallback(
    (secret: RepoSecret) =>
      update({
        secrets: [
          ...draft.secrets.filter((item) => item.name !== secret.name),
          secret,
        ],
      }),
    [draft.secrets, update]
  );
  const setRole = (roleId: string) => (on: boolean) =>
    update({
      allowedRoles: on
        ? [...draft.allowedRoles, roleId]
        : draft.allowedRoles.filter((item) => item !== roleId),
    });
  const rebuild = useCallback(() => {
    update({ setupStatus: "building", imageBuilt: null });
    toast("Rebuilding the sandbox image", {
      description: "Sessions keep using the current image until it's ready.",
    });
  }, [update]);
  const builtLabel = draft.imageBuilt
    ? `Image built ${draft.imageBuilt}`
    : "No image yet";

  return (
    <>
      <header className="flex items-start gap-3.5">
        <RepoTile size={48} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xl leading-[1.3] font-semibold tracking-[-0.018em]">
            <RepoName name={draft.name} />
          </p>
          <div className="text-fg-2 mt-1 flex flex-wrap items-center gap-1.5 text-sm">
            <SetupStatusBadge status={draft.setupStatus} />
            <span className="text-fg-3 text-xs">{builtLabel}</span>
          </div>
        </div>
      </header>
      <p className="text-fg-2 mt-3.5 text-base leading-[1.55]">
        {draft.description}
      </p>

      <SheetSection title="Setup script">
        <p className="text-fg-2 mb-3 text-sm">
          Runs when the sandbox image is built. Workers run the test command
          before they report a fix.
        </p>
        <div className="flex flex-col gap-3">
          <FormField htmlFor={`${id}-install`} label="Install">
            <Input
              className="font-mono text-sm"
              id={`${id}-install`}
              onChange={setCommand("installCommand")}
              placeholder="pnpm install"
              spellCheck={false}
              value={draft.installCommand}
            />
          </FormField>
          <FormField htmlFor={`${id}-test`} label="Test">
            <Input
              className="font-mono text-sm"
              id={`${id}-test`}
              onChange={setCommand("testCommand")}
              placeholder="pnpm test"
              spellCheck={false}
              value={draft.testCommand}
            />
          </FormField>
          <div>
            <Button
              disabled={draft.setupStatus === "building"}
              onClick={rebuild}
              size="sm"
              type="button"
              variant="secondary"
            >
              <RefreshCwIcon />
              Rebuild image
            </Button>
          </div>
        </div>
      </SheetSection>

      <SheetSection meta={draft.secrets.length} title="Environment secrets">
        {draft.secrets.length > 0 ? (
          <ul className="overflow-hidden rounded-xl border">
            {draft.secrets.map((secret) => (
              <SecretRow
                key={secret.name}
                onRemove={removeSecret}
                secret={secret}
              />
            ))}
          </ul>
        ) : (
          <p className="text-fg-3 rounded-xl border border-dashed px-3.5 py-3 text-sm">
            No secrets yet. Workers only see the secrets you add here.
          </p>
        )}
        <AddSecret onAdd={addSecret} />
      </SheetSection>

      <SheetSection title="Sandbox size">
        <fieldset className="grid grid-cols-3 gap-2 border-0 p-0 max-sm:grid-cols-1">
          <legend className="sr-only">Sandbox size</legend>
          {sandboxSizes.map((size) => (
            <SizeOption
              checked={draft.sandboxSize === size}
              key={size}
              name={`${id}-size`}
              onSelect={setSize}
              size={size}
            />
          ))}
        </fieldset>
      </SheetSection>

      <SheetSection
        meta={`${draft.allowedRoles.length} of ${agentRoles.length}`}
        title="Roles that can work here"
      >
        <ul className="overflow-hidden rounded-xl border">
          {agentRoles.map((role) => (
            <ToggleRow
              control={
                <Switch
                  checked={draft.allowedRoles.includes(role.id)}
                  id={`${id}-role-${role.id}`}
                  onCheckedChange={setRole(role.id)}
                />
              }
              description={role.purpose}
              icon={<RoleAvatar role={role} size={28} />}
              id={`${id}-role-${role.id}`}
              key={role.id}
              title={role.name}
            />
          ))}
        </ul>
      </SheetSection>
    </>
  );
};

const RepoEditor = ({
  formId,
  repo,
  onSave,
}: {
  formId: string;
  onSave: (repo: Repository) => void;
  repo: Repository;
}) => {
  const [draft, setDraft] = useState(repo);
  const update = useCallback(
    (patch: Partial<Repository>) =>
      setDraft((current) => ({ ...current, ...patch })),
    []
  );
  const submit = useCallback(() => {
    const hasSetup = draft.installCommand.trim() && draft.testCommand.trim();
    const needsBuild = draft.setupStatus === "needs-setup" && hasSetup;
    onSave(needsBuild ? { ...draft, setupStatus: "building" } : draft);
  }, [draft, onSave]);
  return (
    <SheetForm id={formId} onSubmit={submit}>
      <RepoForm draft={draft} update={update} />
    </SheetForm>
  );
};

interface RepoSheetProps {
  onClose: () => void;
  onSave: (repo: Repository) => void;
  repo: Repository | undefined;
}

/** `?repo=<id>` settings drawer for one connected repository. */
export const RepoSheet = ({ repo, onClose, onSave }: RepoSheetProps) => {
  const formId = useId();
  const [shown, setShown] = useState(repo);
  if (repo && repo !== shown) {
    setShown(repo);
  }
  return (
    <EditSheet
      crumb="Repositories"
      description="Sandbox setup, secrets and which agent roles can work in this repository."
      formId={formId}
      onClose={onClose}
      open={repo !== undefined}
      submitLabel="Save changes"
      title={shown?.name ?? ""}
    >
      {shown ? (
        <RepoEditor
          formId={formId}
          key={shown.id}
          onSave={onSave}
          repo={shown}
        />
      ) : null}
    </EditSheet>
  );
};
