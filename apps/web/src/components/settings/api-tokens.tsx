import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { useQuery } from "@tanstack/react-query";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { KeyRoundIcon, PlusIcon } from "lucide-react";
import type { ChangeEvent, FormEvent, MouseEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { CopyButton } from "#/components/harnesses/connect-steps.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { SettingsPanel } from "#/components/settings/settings-page.tsx";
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
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useSkipConfirm } from "#/lib/confirm-delete.ts";
import { useFormatDate } from "#/lib/format-date.ts";
import { errorMessage, formatAgo } from "#/lib/repositories.ts";

// Settings > API tokens (docs/handoff-mcp-design.md, "Auth"): a member's own
// bearer tokens for the Handoff MCP server. A new token is shown once, with
// a ready-to-paste Claude Code command; afterwards only its prefix is.

type TokenView = FunctionReturnType<typeof api.apiTokens.list>[number];
type Access = "read" | "write";

export const apiTokensQuery = convexQuery(api.apiTokens.list, {});
export const mcpEndpointQuery = convexQuery(api.apiTokens.endpoint, {});

const TOKEN_PLACEHOLDER = "<token>";
const EXPIRY_OPTIONS = [
  { days: "7", label: "7 days" },
  { days: "30", label: "30 days" },
  { days: "90", label: "90 days" },
  { days: "365", label: "1 year" },
] as const;
const DEFAULT_EXPIRY = "90";
const NAME_MAX = 60;

/** The `claude mcp add` command for the endpoint, with a token or a placeholder. */
export const claudeCodeCommand = (url: string, token = TOKEN_PLACEHOLDER) =>
  `claude mcp add --transport http handoff ${url} --header "Authorization: Bearer ${token}"`;

const tokenState = (token: TokenView, now: number) => {
  if (token.revokedAt !== null) {
    return { label: "Revoked", tone: "default" as const, live: false };
  }
  if (token.expiresAt !== null && token.expiresAt <= now) {
    return { label: "Expired", tone: "amber" as const, live: false };
  }
  return token.access === "write"
    ? { label: "Read and write", tone: "brand" as const, live: true }
    : { label: "Read only", tone: "default" as const, live: true };
};

/** A command block with a copy button (monospace, wraps on narrow screens). */
export const CommandBlock = ({
  label,
  text,
}: {
  label: string;
  text: string;
}) => (
  <div className="bg-surface-2 flex items-start gap-2 rounded-lg border px-3 py-2">
    <code className="text-foreground min-w-0 flex-1 font-mono text-xs leading-5 break-all">
      {text}
    </code>
    <CopyButton label={label} text={text} />
  </div>
);

const RevokeToken = ({ token }: { token: TokenView }) => {
  const revoke = useMutation(api.apiTokens.revoke);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const confirm = useCallback(
    async (event?: MouseEvent<HTMLButtonElement>) => {
      event?.preventDefault();
      setPending(true);
      try {
        await revoke({ id: token._id });
        toast.success(`Revoked ${token.name}`);
        setOpen(false);
      } catch (error) {
        toast.error(
          errorMessage(error, "Couldn't revoke the token. Try again.")
        );
      } finally {
        setPending(false);
      }
    },
    [revoke, token]
  );
  const skipConfirm = useSkipConfirm(confirm);
  return (
    <AlertDialog onOpenChange={setOpen} open={open}>
      <AlertDialogTrigger asChild onClick={skipConfirm}>
        <Button size="sm" variant="ghost">
          Revoke
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Revoke {token.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Clients using it stop working at once. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={confirm}>
            {pending ? <Spinner /> : null}
            {pending ? "Revoking…" : "Revoke"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const TokenRow = ({ token, now }: { now: number; token: TokenView }) => {
  const format = useFormatDate();
  const state = tokenState(token, now);
  const used =
    token.lastUsedAt === null
      ? "Never used"
      : `Used ${formatAgo(token.lastUsedAt, now)}`;
  const expires =
    token.expiresAt === null
      ? "No expiry"
      : `Expires ${format.date(token.expiresAt, { withYear: true })}`;
  return (
    <li className="flex items-center gap-3 border-b px-3.5 py-3 last:border-b-0">
      <KeyRoundIcon aria-hidden="true" className="text-fg-3 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{token.name}</span>
          <Badge variant={state.tone}>{state.label}</Badge>
        </div>
        <div className="text-fg-3 mt-0.5 text-xs">
          <code className="font-mono">{token.prefix}…</code> · Created{" "}
          {format.date(token.createdAt, { withYear: true })} · {used}
          {state.live ? ` · ${expires}` : ""}
        </div>
      </div>
      {state.live ? <RevokeToken token={token} /> : null}
    </li>
  );
};

/** The member's tokens, newest first. */
export const ApiTokenList = () => {
  const { data: tokens } = useQuery(apiTokensQuery);
  const now = Date.now();
  if (!tokens) {
    return (
      <SettingsPanel>
        <Skeleton className="m-3.5 h-9" />
      </SettingsPanel>
    );
  }
  if (tokens.length === 0) {
    return (
      <EmptyState
        description="Create a token to use your workspace from Claude Code or another MCP client."
        icon={KeyRoundIcon}
        title="No API tokens yet"
      />
    );
  }
  return (
    <SettingsPanel>
      <ul aria-label="API tokens">
        {tokens.map((token) => (
          <TokenRow key={token._id} now={now} token={token} />
        ))}
      </ul>
    </SettingsPanel>
  );
};

interface Created {
  id: Id<"apiTokens">;
  token: string;
}

const CreateForm = ({
  onCreated,
  onCancel,
}: {
  onCancel: () => void;
  onCreated: (created: Created) => void;
}) => {
  const create = useAction(api.apiTokens.create);
  const [name, setName] = useState("");
  const [access, setAccess] = useState<Access>("read");
  const [expiry, setExpiry] = useState<string>(DEFAULT_EXPIRY);
  const [pending, setPending] = useState(false);
  const nameId = useId();
  const accessId = useId();
  const expiryId = useId();
  const onName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    []
  );
  const onAccess = useCallback(
    (value: string) => setAccess(value === "write" ? "write" : "read"),
    []
  );
  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setPending(true);
      try {
        const result = await create({
          name: name.trim(),
          access,
          expiresInDays: Number(expiry),
        });
        onCreated({ id: result.id, token: result.token });
      } catch (error) {
        toast.error(
          errorMessage(error, "Couldn't create the token. Try again.")
        );
      } finally {
        setPending(false);
      }
    },
    [access, create, expiry, name, onCreated]
  );
  return (
    <form className="flex flex-col gap-3.5" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          autoFocus
          id={nameId}
          maxLength={NAME_MAX}
          onChange={onName}
          placeholder="Claude Code on my laptop"
          value={name}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={accessId}>Access</Label>
        <Select onValueChange={onAccess} value={access}>
          <SelectTrigger className="w-full" id={accessId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="read">Read only</SelectItem>
            <SelectItem value="write">Read and write</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-fg-3 text-xs">
          {access === "write"
            ? "Can change what your role allows (roles, repositories, rules…). Deletions and privilege changes still need the app."
            : "Can read roles, repositories, threads and signals. Changes nothing."}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={expiryId}>Expires after</Label>
        <Select onValueChange={setExpiry} value={expiry}>
          <SelectTrigger className="w-full" id={expiryId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EXPIRY_OPTIONS.map((option) => (
              <SelectItem key={option.days} value={option.days}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <DialogFooter>
        <Button onClick={onCancel} type="button" variant="secondary">
          Cancel
        </Button>
        <Button disabled={pending || name.trim().length === 0} type="submit">
          {pending ? <Spinner /> : null}
          {pending ? "Creating…" : "Create token"}
        </Button>
      </DialogFooter>
    </form>
  );
};

const ShowOnce = ({
  created,
  onDone,
}: {
  created: Created;
  onDone: () => void;
}) => {
  const { data: endpoint } = useQuery(mcpEndpointQuery);
  return (
    <div className="flex flex-col gap-3.5">
      <p className="text-fg-2 text-sm">
        Copy it now: you won't see it again. Anyone with it can act as you in
        this workspace, so keep it out of repositories and chats.
      </p>
      <CommandBlock label="Copy token" text={created.token} />
      {endpoint ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Add it to Claude Code</span>
          <CommandBlock
            label="Copy command"
            text={claudeCodeCommand(endpoint.url, created.token)}
          />
        </div>
      ) : null}
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </div>
  );
};

/** "New token" button and its dialog (create, then show the token once). */
export const CreateTokenButton = () => {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const onOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) {
      setCreated(null);
    }
  }, []);
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const show = useCallback(() => setOpen(true), []);
  return (
    <>
      <Button onClick={show} size="sm">
        <PlusIcon />
        New token
      </Button>
      <Dialog onOpenChange={onOpenChange} open={open}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {created ? "Your new token" : "New API token"}
            </DialogTitle>
            <DialogDescription>
              {created
                ? "Shown once. Handoff only keeps a hash of it."
                : "For Claude Code or any MCP client. It acts as you, limited to what your role allows."}
            </DialogDescription>
          </DialogHeader>
          {created ? (
            <ShowOnce created={created} onDone={close} />
          ) : (
            <CreateForm onCancel={close} onCreated={setCreated} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

/** The endpoint URL and a config snippet with a placeholder token. */
export const McpConnectInfo = () => {
  const { data: endpoint } = useQuery(mcpEndpointQuery);
  if (!endpoint) {
    return <Skeleton className="mt-3 h-16" />;
  }
  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Endpoint</span>
        <CommandBlock label="Copy URL" text={endpoint.url} />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Claude Code</span>
        <CommandBlock
          label="Copy command"
          text={claudeCodeCommand(endpoint.url)}
        />
      </div>
    </div>
  );
};
