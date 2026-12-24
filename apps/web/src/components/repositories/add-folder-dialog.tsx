import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { Folder01Icon } from "@hugeicons/core-free-icons";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "#/components/ui/field.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  folderName,
  useAddLocalFolder,
  useBrowseFolder,
} from "#/lib/local-folders.ts";

interface AddFolderDialogProps {
  /** Called with the new (or already added) repository. */
  onAdded?: (repositoryId: Id<"repositories">) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** The folder isn't a git repository yet: offer `git init` + a first commit. */
interface NeedsGit {
  message: string;
  path: string;
}

const PLACEHOLDER = "C:\\Users\\you\\projects\\my-app or /home/you/my-app";

const AddFolderForm = ({
  onAdded,
  onClose,
}: {
  onAdded?: (repositoryId: Id<"repositories">) => void;
  onClose: () => void;
}) => {
  const inputId = useId();
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [needsGit, setNeedsGit] = useState<NeedsGit | null>(null);
  const { add, pending } = useAddLocalFolder(setError);
  const picker = useBrowseFolder();
  const [browsing, setBrowsing] = useState(false);

  const submit = useCallback(
    async (target: string, initGit: boolean) => {
      setError(null);
      const result = await add(target, initGit);
      if (!result) {
        return;
      }
      if (!result.ok) {
        if (result.code === "not_a_repo") {
          setNeedsGit({ path: target, message: result.message });
          return;
        }
        setError(result.message);
        return;
      }
      const name = folderName(target);
      toast.success(
        result.alreadyAdded ? `${name} was already added` : `Added ${name}`
      );
      onAdded?.(result.repositoryId);
      onClose();
    },
    [add, onAdded, onClose]
  );

  const onSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      const trimmed = path.trim();
      if (!trimmed) {
        setError("Enter the folder's full path.");
        return;
      }
      submit(trimmed, false).catch(() => undefined);
    },
    [path, submit]
  );

  const onBrowse = useCallback(async () => {
    setBrowsing(true);
    try {
      const picked = await picker.browse("Choose a project folder");
      if ("path" in picked) {
        setPath(picked.path);
        setNeedsGit(null);
        setError(null);
      } else if ("error" in picked) {
        setError(picked.error);
      }
    } finally {
      setBrowsing(false);
    }
  }, [picker]);

  const onChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setPath(event.target.value);
    setNeedsGit(null);
    setError(null);
  }, []);

  const initialize = useCallback(() => {
    if (needsGit) {
      submit(needsGit.path, true).catch(() => undefined);
    }
  }, [needsGit, submit]);

  let footer: ReactNode = (
    <Button disabled={pending} type="submit">
      {pending ? <Spinner /> : null}
      {pending ? "Checking…" : "Add folder"}
    </Button>
  );
  if (needsGit) {
    footer = (
      <Button disabled={pending} onClick={initialize} type="button">
        {pending ? <Spinner /> : null}
        {pending ? "Setting up…" : "Set up git and add"}
      </Button>
    );
  }

  return (
    <form className="flex min-h-0 flex-col" onSubmit={onSubmit}>
      <DialogHeader className="px-4 pt-3.5 text-left">
        <DialogTitle className="flex items-center gap-2">
          <Icon className="size-4" icon={Folder01Icon} />
          Add a folder
        </DialogTitle>
        <DialogDescription>
          A project folder on this computer. Agents work on their own copy and
          bring their changes back as a branch in it. Your files only change
          when you merge.
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3.5 px-4 py-3.5">
        <Field>
          <FieldLabel htmlFor={inputId}>Folder</FieldLabel>
          <div className="flex gap-2">
            <Input
              aria-invalid={error ? true : undefined}
              autoComplete="off"
              autoFocus
              className="min-w-0 flex-1 font-mono text-xs"
              id={inputId}
              onChange={onChange}
              placeholder={PLACEHOLDER}
              spellCheck={false}
              value={path}
            />
            {picker.available ? (
              <Button
                disabled={pending || browsing}
                onClick={onBrowse}
                type="button"
                variant="secondary"
              >
                {browsing ? <Spinner /> : null}
                Browse…
              </Button>
            ) : null}
          </div>
          {error ? (
            <FieldError>{error}</FieldError>
          ) : (
            <FieldDescription>
              The folder you work in, usually a git repository.
            </FieldDescription>
          )}
        </Field>
        {needsGit ? (
          <p
            className="text-fg-2 rounded-xl border border-dashed px-3.5 py-3 text-sm"
            role="alert"
          >
            {needsGit.message} Handoff can run <code>git init</code> there and
            commit what's in it now, so agents have something to start from.
          </p>
        ) : null}
      </div>
      <DialogFooter className="border-t px-4 py-3 sm:items-center">
        <Button onClick={onClose} type="button" variant="secondary">
          Cancel
        </Button>
        {footer}
      </DialogFooter>
    </form>
  );
};

/** Adds a project folder on this computer as a repository (desktop app). */
export const AddFolderDialog = ({
  onAdded,
  onOpenChange,
  open,
}: AddFolderDialogProps) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="gap-0 p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92vh] max-sm:max-w-full max-sm:rounded-t-[14px] max-sm:rounded-b-none">
        {open ? <AddFolderForm onAdded={onAdded} onClose={close} /> : null}
      </DialogContent>
    </Dialog>
  );
};

/** "Add a folder" from anywhere: `open()` it, render `dialog`. */
export const useAddFolderDialog = (
  onAdded?: (repositoryId: Id<"repositories">) => void
): { dialog: ReactNode; open: () => void } => {
  const [isOpen, setOpen] = useState(false);
  const open = useCallback(() => setOpen(true), []);
  const dialog = isOpen ? (
    <AddFolderDialog onAdded={onAdded} onOpenChange={setOpen} open />
  ) : null;
  return { dialog, open };
};
