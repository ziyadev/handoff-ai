import {
  slugify,
  WORKSPACE_NAME_MAX,
} from "@handoff/backend/convex/permissions";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "#/components/auth/auth-controls.tsx";
import {
  SlugField,
  useSlugStatus,
} from "#/components/settings/workspace/slug-field.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Field, FieldLabel } from "#/components/ui/field.tsx";
import { Input } from "#/components/ui/input.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";

interface CreateWorkspaceDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

const CreateWorkspaceForm = ({ onDone }: { onDone: () => void }) => {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [pending, setPending] = useState(false);
  const status = useSlugStatus(slug);

  const changeName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const next = event.target.value;
      setName(next);
      if (!slugEdited) {
        setSlug(slugify(next));
      }
    },
    [slugEdited]
  );
  const changeSlug = useCallback((next: string) => {
    setSlugEdited(true);
    setSlug(next);
  }, []);

  const canSubmit = name.trim().length > 0 && status === "available";

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!canSubmit) {
        return;
      }
      setPending(true);
      // Better Auth makes the new workspace active for this session.
      const { error } = await authClient.organization.create({
        name: name.trim(),
        slug,
      });
      setPending(false);
      if (error) {
        toast.error(authErrorMessage(error));
        return;
      }
      toast.success(`Created ${name.trim()}`);
      onDone();
    },
    [canSubmit, name, slug, onDone]
  );

  return (
    <form className="flex flex-col gap-3.5" onSubmit={submit}>
      <Field>
        <FieldLabel htmlFor="create-ws-name">Workspace name</FieldLabel>
        <Input
          autoFocus
          id="create-ws-name"
          maxLength={WORKSPACE_NAME_MAX}
          onChange={changeName}
          placeholder="Acme Robotics"
          value={name}
        />
      </Field>
      <Field>
        <SlugField
          id="create-ws-slug"
          onChange={changeSlug}
          status={status}
          value={slug}
        />
      </Field>
      <DialogFooter className="-mx-4 -mb-4 border-t px-4 py-3">
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <SubmitButton
          className="w-auto"
          disabled={!canSubmit}
          pending={pending}
          size="default"
        >
          Create workspace
        </SubmitButton>
      </DialogFooter>
    </form>
  );
};

/** "Create workspace" (name + URL); the new workspace becomes active. */
export const CreateWorkspaceDialog = ({
  open,
  onOpenChange,
}: CreateWorkspaceDialogProps) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(420px,calc(100%-2rem))]">
        <DialogHeader className="text-left">
          <DialogTitle>Create workspace</DialogTitle>
          <DialogDescription>
            A separate space for a team, with its own members, threads and
            agents. You'll be its owner.
          </DialogDescription>
        </DialogHeader>
        {/* Remounted per open so the form starts empty. */}
        {open ? <CreateWorkspaceForm onDone={close} /> : null}
      </DialogContent>
    </Dialog>
  );
};
