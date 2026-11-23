import { api } from "@handoff/backend/convex/_generated/api";
import {
  Add01Icon,
  AlertCircleIcon,
  Delete02Icon,
  Key01Icon,
} from "@hugeicons/core-free-icons";
import { useAction, useMutation } from "convex/react";
import type { ChangeEvent, FormEvent, MouseEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { SheetSection, Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#/components/ui/alert-dialog.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { useSkipConfirm } from "#/lib/confirm-delete.ts";
import type { Repository, RepositorySecret } from "#/lib/repositories.ts";
import {
  errorMessage,
  formatAgo,
  MAX_SECRET_VALUE_LENGTH,
  secretNameProblem,
} from "#/lib/repositories.ts";

const NOT_NAME_CHAR = /[^A-Z0-9_]/gu;
const NAME_SEPARATOR = /[\s-]/gu;

/** Uppercases as they type and turns spaces and dashes into underscores. */
const normalizeName = (raw: string) =>
  raw.toUpperCase().replace(NAME_SEPARATOR, "_").replace(NOT_NAME_CHAR, "");

const valueProblem = (value: string) => {
  if (!value) {
    return "Enter a value.";
  }
  if (value.length > MAX_SECRET_VALUE_LENGTH) {
    return "That value is too long (16 KB max).";
  }
  return null;
};

const useSetSecret = (repo: Repository) => {
  const setSecret = useAction(api.repositories.setSecret);
  const [pending, setPending] = useState(false);
  const save = useCallback(
    async (name: string, value: string, verb: "Added" | "Replaced") => {
      setPending(true);
      try {
        await setSecret({ repositoryId: repo._id, name, value });
        toast.success(`${verb} ${name}`);
        return true;
      } catch (error) {
        toast.error(
          errorMessage(error, "Couldn't save the secret. Try again.")
        );
        return false;
      } finally {
        setPending(false);
      }
    },
    [repo._id, setSecret]
  );
  return { save, pending };
};

const RemoveSecret = ({ secret }: { secret: RepositorySecret }) => {
  const removeSecret = useMutation(api.repositories.removeSecret);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const confirm = useCallback(
    async (event?: MouseEvent<HTMLButtonElement>) => {
      event?.preventDefault();
      setPending(true);
      try {
        await removeSecret({ secretId: secret._id });
        toast.success(`Removed ${secret.name}`);
        setOpen(false);
      } catch (error) {
        toast.error(
          errorMessage(error, "Couldn't remove the secret. Try again.")
        );
      } finally {
        setPending(false);
      }
    },
    [removeSecret, secret]
  );
  const skipConfirm = useSkipConfirm(confirm);
  return (
    <AlertDialog onOpenChange={setOpen} open={open}>
      <AlertDialogTrigger asChild onClick={skipConfirm}>
        <Button
          aria-label={`Remove ${secret.name}`}
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={Delete02Icon} />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {secret.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Agents stop getting this variable on their next run. The value can't
            be recovered.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={confirm}>
            {pending ? <Spinner /> : null}
            {pending ? "Removing…" : "Remove"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const ReplaceForm = ({
  repo,
  secret,
  onDone,
}: {
  onDone: () => void;
  repo: Repository;
  secret: RepositorySecret;
}) => {
  const { save, pending } = useSetSecret(repo);
  const [value, setValue] = useState("");
  const onValue = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setValue(event.target.value),
    []
  );
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = valueProblem(value);
    if (problem) {
      toast.error(problem);
      return;
    }
    if (await save(secret.name, value, "Replaced")) {
      onDone();
    }
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2 px-3.5 pb-2.5"
      onSubmit={submit}
    >
      <Input
        aria-label={`New value for ${secret.name}`}
        autoComplete="off"
        autoFocus
        className="h-6.5 min-w-0 flex-1 basis-[200px] font-mono text-xs"
        onChange={onValue}
        placeholder="New value"
        spellCheck={false}
        type="password"
        value={value}
      />
      <Button onClick={onDone} size="sm" type="button" variant="ghost">
        Cancel
      </Button>
      <Button disabled={pending || !value} size="sm" type="submit">
        {pending ? <Spinner /> : null}
        Replace
      </Button>
    </form>
  );
};

const SecretRow = ({
  repo,
  secret,
  canManage,
}: {
  canManage: boolean;
  repo: Repository;
  secret: RepositorySecret;
}) => {
  const [replacing, setReplacing] = useState(false);
  const startReplace = useCallback(() => setReplacing(true), []);
  const stopReplace = useCallback(() => setReplacing(false), []);
  return (
    <li className="border-divider border-t first:border-t-0">
      <div className="flex min-h-10 items-center gap-2.5 py-1.5 pr-1.5 pl-3.5">
        <Icon className="text-fg-4 size-3.5 shrink-0" icon={Key01Icon} />
        <code className="min-w-0 flex-1 truncate font-mono text-xs">
          {secret.name}
        </code>
        <span
          aria-hidden="true"
          className="text-fg-3 font-mono text-xs max-sm:hidden"
        >
          ••••••••
        </span>
        <span className="text-fg-3 shrink-0 text-xs">
          Updated {formatAgo(secret.updatedAt)}
        </span>
        {canManage ? (
          <>
            <Button
              disabled={replacing}
              onClick={startReplace}
              size="sm"
              variant="ghost"
            >
              Replace
            </Button>
            <RemoveSecret secret={secret} />
          </>
        ) : null}
      </div>
      {replacing ? (
        <ReplaceForm onDone={stopReplace} repo={repo} secret={secret} />
      ) : null}
    </li>
  );
};

const AddSecret = ({ repo }: { repo: Repository }) => {
  const id = useId();
  const { save, pending } = useSetSecret(repo);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const onName = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setName(normalizeName(event.target.value));
    setError(null);
  }, []);
  const onValue = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setValue(event.target.value);
    setError(null);
  }, []);
  const exists = repo.secrets.some((secret) => secret.name === name);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = secretNameProblem(name) ?? valueProblem(value);
    if (problem) {
      setError(problem);
      return;
    }
    if (await save(name, value, exists ? "Replaced" : "Added")) {
      setName("");
      setValue("");
    }
  };
  return (
    <form className="mt-2 flex flex-col gap-1.5" onSubmit={submit}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-describedby={error ? `${id}-error` : undefined}
          aria-invalid={error ? true : undefined}
          aria-label="Secret name"
          autoComplete="off"
          className="h-6.5 min-w-0 flex-1 basis-[160px] font-mono text-xs"
          onChange={onName}
          placeholder="SECRET_NAME"
          spellCheck={false}
          value={name}
        />
        <Input
          aria-label="Secret value"
          autoComplete="off"
          className="h-6.5 min-w-0 flex-1 basis-[160px] font-mono text-xs"
          onChange={onValue}
          placeholder="Value"
          spellCheck={false}
          type="password"
          value={value}
        />
        <Button
          disabled={pending || !name || !value}
          size="sm"
          type="submit"
          variant="secondary"
        >
          {pending ? <Spinner /> : <Icon icon={Add01Icon} />}
          {exists ? "Replace secret" : "Add secret"}
        </Button>
      </div>
      {error ? (
        <p
          className="text-red flex items-start gap-1 text-xs"
          id={`${id}-error`}
          role="alert"
        >
          <Icon className="mt-px size-3 shrink-0" icon={AlertCircleIcon} />
          {error}
        </p>
      ) : null}
    </form>
  );
};

/** Write-only env vars injected into agent runs on this repository. */
export const RepoSecrets = ({
  repo,
  canManage,
}: {
  canManage: boolean;
  repo: Repository;
}) => {
  const { secrets } = repo;
  const emptyCopy = canManage
    ? "No secrets yet. Agents only see the secrets you add here."
    : "No secrets yet.";
  return (
    <SheetSection meta={secrets.length} title="Environment secrets">
      <p className="text-fg-2 mb-3 text-sm">
        Injected as environment variables when agents run on this repository.
        Values are encrypted and never shown again.
      </p>
      {secrets.length > 0 ? (
        <ul className="overflow-hidden rounded-xl border">
          {secrets.map((secret) => (
            <SecretRow
              canManage={canManage}
              key={secret._id}
              repo={repo}
              secret={secret}
            />
          ))}
        </ul>
      ) : (
        <p className="text-fg-3 rounded-xl border border-dashed px-3.5 py-3 text-sm">
          {emptyCopy}
        </p>
      )}
      {canManage ? <AddSecret repo={repo} /> : null}
    </SheetSection>
  );
};
