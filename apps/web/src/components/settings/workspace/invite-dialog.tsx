import {
  DEFAULT_INVITE_ROLE,
  ROLE_DESCRIPTIONS,
} from "@handoff/backend/convex/permissions";
import { UserAdd01Icon } from "@hugeicons/core-free-icons";
import type { ChangeEvent, FormEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "#/components/auth/auth-controls.tsx";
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
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";

export interface RoleOption {
  label: string;
  value: string;
}

interface InviteDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organizationId: string;
  roleOptions: RoleOption[];
  workspaceName: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

const InviteForm = ({
  organizationId,
  roleOptions,
  onDone,
}: {
  onDone: () => void;
  organizationId: string;
  roleOptions: RoleOption[];
}) => {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>(
    roleOptions.some((option) => option.value === DEFAULT_INVITE_ROLE)
      ? DEFAULT_INVITE_ROLE
      : (roleOptions[0]?.value ?? DEFAULT_INVITE_ROLE)
  );
  const [pending, setPending] = useState(false);
  const changeEmail = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setEmail(event.target.value),
    []
  );
  const valid = EMAIL_PATTERN.test(email.trim());

  const send = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!valid) {
        return;
      }
      setPending(true);
      const { error } = await authClient.organization.inviteMember({
        email: email.trim(),
        // Dynamic roles are typed as strings at runtime.
        role: role as "owner",
        organizationId,
      });
      setPending(false);
      if (error) {
        toast.error(authErrorMessage(error));
        return;
      }
      toast.success(`Invitation sent to ${email.trim()}`);
      onDone();
    },
    [email, role, organizationId, onDone, valid]
  );

  return (
    <form className="flex flex-col gap-3.5" onSubmit={send}>
      <Field>
        <FieldLabel htmlFor="invite-email">Email</FieldLabel>
        <Input
          autoComplete="off"
          autoFocus
          id="invite-email"
          onChange={changeEmail}
          placeholder="name@company.com"
          type="email"
          value={email}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="invite-role">Role</FieldLabel>
        <Select onValueChange={setRole} value={role}>
          <SelectTrigger className="w-full" id="invite-role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectGroup>
              {roleOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <span className="text-fg-3 text-xs">
          {ROLE_DESCRIPTIONS[role] ?? "Custom role"}
        </span>
      </Field>
      <DialogFooter className="-mx-4 -mb-4 border-t px-4 py-3">
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <SubmitButton
          className="w-auto"
          disabled={!valid}
          pending={pending}
          size="default"
        >
          <span className="inline-flex items-center gap-1.5">
            <Icon className="size-3.5" icon={UserAdd01Icon} />
            Send invite
          </span>
        </SubmitButton>
      </DialogFooter>
    </form>
  );
};

/** Invite by email + role (Better Auth inviteMember; the link is emailed). */
export const InviteDialog = ({
  open,
  onOpenChange,
  organizationId,
  roleOptions,
  workspaceName,
}: InviteDialogProps) => {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(420px,calc(100%-2rem))]">
        <DialogHeader className="text-left">
          <DialogTitle>Invite member</DialogTitle>
          <DialogDescription>
            They'll get an email with a link to join {workspaceName}. Invites
            expire after 7 days.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <InviteForm
            onDone={close}
            organizationId={organizationId}
            roleOptions={roleOptions}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
