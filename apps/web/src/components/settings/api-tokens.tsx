import { api } from "@handoff/backend/convex/_generated/api";
import {
  Add01Icon,
  Alert02Icon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  Key01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useAction, useMutation } from "convex/react";
import type { ChangeEvent, FormEvent, MouseEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { CodeBlock } from "#/components/settings/code-block.tsx";
import { SettingsPanel } from "#/components/settings/settings-page.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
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
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import { Icon } from "#/components/ui/icon.tsx";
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
import type {
  RevealedToken,
  TokenAccess,
  TokenView,
} from "#/lib/api-tokens.ts";
import {
  apiTokensQuery,
  clearRevealedToken,
  expiresSoon,
  isLiveToken,
  revealToken,
} from "#/lib/api-tokens.ts";
import { useSkipConfirm } from "#/lib/confirm-delete.ts";
import { useFormatDate } from "#/lib/format-date.ts";
import { errorMessage, formatAgo } from "#/lib/repositories.ts";

// Settings > API tokens (docs/handoff-mcp-design.md, "Auth"): a member's own
// bearer tokens for the Handoff MCP server. A new token's secret is shown
// once; afterwards only its prefix is. Connecting a client with it lives on
// Settings > MCP server.

const EXPIRY_OPTIONS = [
  { days: "7", label: "7 days" },
  { days: "30", label: "30 days" },
  { days: "90", label: "90 days" },
  { days: "365", label: "1 year" },
] as const;
const DEFAULT_EXPIRY = "90";
const NAME_MAX = 60;
const DAY_MS = 86_400_000;

const ACCESS_OPTIONS: readonly {
  description: string;
  label: string;
  value: TokenAccess;
}[] = [
  {
    value: "read",
    label: "Read only",
    description:
      "See roles, repositories, orchestrators, signals and threads. Changes nothing.",
  },
  {
    value: "write",
    label: "Read and write",
    description:
      "Also change what your role allows. Deletions and privilege changes still need the app.",
  },
];

const accessLabel = (access: TokenAccess) =>
  access === "write" ? "Read and write" : "Read only";

// ---- Create ------------------------------------------------------------------------

const AccessOption = ({
  option,
  checked,
  name,
  onSelect,
}: {
  checked: boolean;
  name: string;
  onSelect: (value: TokenAccess) => void;
  option: (typeof ACCESS_OPTIONS)[number];
}) => {
  const select = useCallback(
    () => onSelect(option.value),
    [onSelect, option.value]
  );
  return (
    <label
      className={cn(
        "flex cursor-pointer flex-col gap-0.5 rounded-lg border p-2.5 transition-colors has-[:focus-visible]:shadow-[0_0_0_3px_var(--brand-soft)]",
        checked
          ? "border-brand-line bg-brand-soft"
          : "hover:border-border-strong hover:bg-surface-2"
      )}
    >
      <input
        checked={checked}
        className="sr-only"
        name={name}
        onChange={select}
        type="radio"
        value={option.value}
      />
      <span className="text-sm font-medium">{option.label}</span>
      <span className="text-fg-2 text-xs leading-normal">
        {option.description}
      </span>
    </label>
  );
};

const CreateForm = ({
  defaultName,
  onCreated,
  onCancel,
}: {
  defaultName: string;
  onCancel: () => void;
  onCreated: (created: RevealedToken) => void;
}) => {
  const create = useAction(api.apiTokens.create);
  const format = useFormatDate();
  const [name, setName] = useState(defaultName);
  const [access, setAccess] = useState<TokenAccess>("read");
  const [expiry, setExpiry] = useState<string>(DEFAULT_EXPIRY);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();
  const expiryId = useId();
  const accessName = useId();
  const errorId = useId();
  const onName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    []
  );
  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setPending(true);
      setError(null);
      const trimmed = name.trim();
      try {
        const result = await create({
          name: trimmed,
          access,
          expiresInDays: Number(expiry),
        });
        onCreated({ id: result.id, name: trimmed, token: result.token });
      } catch (caught) {
        setError(errorMessage(caught, "Couldn't create the token. Try again."));
      } finally {
        setPending(false);
      }
    },
    [access, create, expiry, name, onCreated]
  );
  const expiresOn = format.date(Date.now() + Number(expiry) * DAY_MS, {
    withYear: true,
  });
  return (
    <form className="flex flex-col gap-3.5" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          autoFocus
          id={nameId}
          maxLength={NAME_MAX}
          onChange={onName}
          placeholder="Claude Code on my laptop"
          value={name}
        />
        <p className="text-fg-3 text-xs">
          Name it after where it will live, so you know which one to revoke.
        </p>
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Access</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ACCESS_OPTIONS.map((option) => (
            <AccessOption
              checked={access === option.value}
              key={option.value}
              name={accessName}
              onSelect={setAccess}
              option={option}
            />
          ))}
        </div>
      </fieldset>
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
        <p className="text-fg-3 text-xs">Stops working on {expiresOn}.</p>
      </div>
      {error ? (
        <p className="text-red text-xs" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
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

/** What happens after the secret was shown. */
export type TokenRevealFollowUp = "connect" | "fill";

const ShowOnce = ({
  created,
  followUp,
  onDone,
}: {
  created: RevealedToken;
  followUp: TokenRevealFollowUp;
  onDone: () => void;
}) => (
  <div className="flex flex-col gap-3.5">
    <CodeBlock
      copyLabel="Copy token"
      label={created.name}
      text={created.token}
    />
    <Alert variant="warn">
      <Icon icon={Alert02Icon} />
      <AlertDescription className="text-foreground">
        Copy it now: you won't see it again. Anyone with it can act as you in
        this workspace, so keep it out of repositories and chats.
      </AlertDescription>
    </Alert>
    {followUp === "fill" ? (
      <p className="text-fg-2 text-sm">
        It's filled into the setup snippets on this page until you hide it or
        leave.
      </p>
    ) : null}
    <DialogFooter>
      {followUp === "connect" ? (
        <>
          <Button onClick={onDone} variant="secondary">
            Done
          </Button>
          <Button asChild>
            <Link to="/settings/mcp-server">
              Connect a client
              <Icon icon={ArrowRight02Icon} />
            </Link>
          </Button>
        </>
      ) : (
        <Button onClick={onDone}>Done</Button>
      )}
    </DialogFooter>
  </div>
);

interface CreateTokenDialogProps {
  /** Prefills the name (e.g. the client being set up). */
  defaultName?: string;
  /**
   * `connect` (API tokens page): offer the MCP server page, which fills the
   * secret into its snippets; dismissing forgets the secret. `fill` (MCP
   * server page): the secret stays in the snippets after the dialog closes.
   */
  followUp: TokenRevealFollowUp;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Create a token, then show its secret once. */
export const CreateTokenDialog = ({
  open,
  onOpenChange,
  followUp,
  defaultName = "",
}: CreateTokenDialogProps) => {
  const [created, setCreated] = useState<RevealedToken | null>(null);
  const onCreated = useCallback((token: RevealedToken) => {
    revealToken(token);
    setCreated(token);
  }, []);
  const change = useCallback(
    (next: boolean) => {
      if (!next) {
        if (created && followUp === "connect") {
          clearRevealedToken();
        }
        setCreated(null);
      }
      onOpenChange(next);
    },
    [created, followUp, onOpenChange]
  );
  const close = useCallback(() => change(false), [change]);
  return (
    <Dialog onOpenChange={change} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {created ? "Your new token" : "New API token"}
          </DialogTitle>
          <DialogDescription>
            {created
              ? "Shown once. Handoff only keeps a hash of it."
              : "It acts as you in this workspace, limited to what your role allows."}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <ShowOnce created={created} followUp={followUp} onDone={close} />
        ) : (
          <CreateForm
            defaultName={defaultName}
            onCancel={close}
            onCreated={onCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  );
};

/** "New token" button with its dialog (API tokens page). */
export const CreateTokenButton = ({
  variant = "default",
}: {
  variant?: "default" | "secondary";
}) => {
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  return (
    <>
      <Button onClick={show} size="sm" variant={variant}>
        <Icon icon={Add01Icon} />
        New token
      </Button>
      <CreateTokenDialog
        followUp="connect"
        onOpenChange={setOpen}
        open={open}
      />
    </>
  );
};

// ---- List --------------------------------------------------------------------------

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
        <Button
          aria-label={`Revoke ${token.name}`}
          size="sm"
          variant="destructive-ghost"
        >
          Revoke
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Revoke {token.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Clients using <code className="font-mono">{token.prefix}…</code>{" "}
            stop working at once. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={confirm}>
            {pending ? <Spinner /> : null}
            {pending ? "Revoking…" : "Revoke token"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const HEAD_CELL =
  "whitespace-nowrap px-2 py-2 text-left font-medium text-fg-2 text-xs";
const CELL = "border-divider border-t px-2 py-2.5 align-middle";

const endedLabel = (token: TokenView) =>
  token.revokedAt === null ? "Expired" : "Revoked";

const TokenRow = ({ token, now }: { now: number; token: TokenView }) => {
  const format = useFormatDate();
  const live = isLiveToken(token, now);
  const endedAt = token.revokedAt ?? token.expiresAt;
  const endDate =
    endedAt === null ? "Never" : format.date(endedAt, { withYear: true });
  const lastUsed =
    token.lastUsedAt === null ? "Never" : formatAgo(token.lastUsedAt, now);
  return (
    <tr className={cn(!live && "text-fg-3")}>
      <th className={cn(CELL, "pl-3.5 text-left font-normal")} scope="row">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={cn(
              "max-w-[220px] truncate font-medium",
              live && "text-foreground"
            )}
          >
            {token.name}
          </span>
          <Badge
            variant={live && token.access === "write" ? "brand" : "default"}
          >
            {accessLabel(token.access)}
          </Badge>
        </span>
        <code className="text-fg-3 mt-0.5 block font-mono text-xs">
          {token.prefix}…
        </code>
      </th>
      <td className={cn(CELL, "tabular whitespace-nowrap max-sm:hidden")}>
        {format.date(token.createdAt, { withYear: true })}
      </td>
      <td className={cn(CELL, "tabular whitespace-nowrap")}>{lastUsed}</td>
      <td
        className={cn(
          CELL,
          "tabular whitespace-nowrap",
          live && expiresSoon(token, now) && "text-amber"
        )}
      >
        {live ? endDate : `${endedLabel(token)} ${endDate}`}
      </td>
      <td className={cn(CELL, "pr-2 text-right")}>
        {live ? <RevokeToken token={token} /> : null}
      </td>
    </tr>
  );
};

const TokenTable = ({
  caption,
  endHeading,
  tokens,
  now,
}: {
  caption: string;
  endHeading: string;
  now: number;
  tokens: readonly TokenView[];
}) => (
  <table className="w-full text-sm">
    <caption className="sr-only">{caption}</caption>
    <thead>
      <tr>
        <th className={cn(HEAD_CELL, "pl-3.5")} scope="col">
          Name
        </th>
        <th className={cn(HEAD_CELL, "max-sm:hidden")} scope="col">
          Created
        </th>
        <th className={HEAD_CELL} scope="col">
          Last used
        </th>
        <th className={HEAD_CELL} scope="col">
          {endHeading}
        </th>
        <th className={HEAD_CELL} scope="col">
          <span className="sr-only">Actions</span>
        </th>
      </tr>
    </thead>
    <tbody>
      {tokens.map((token) => (
        <TokenRow key={token._id} now={now} token={token} />
      ))}
    </tbody>
  </table>
);

const InactiveTokens = ({
  tokens,
  now,
}: {
  now: number;
  tokens: readonly TokenView[];
}) => (
  <Collapsible className="mt-3">
    <CollapsibleTrigger className="group text-fg-2 hover:text-foreground focus-visible:outline-ring flex items-center gap-1.5 rounded-md py-1 text-sm font-medium outline-none focus-visible:outline-2 focus-visible:outline-offset-2">
      <Icon
        className="text-fg-4 size-3.5 transition-transform group-data-[state=open]:rotate-90"
        icon={ArrowRight01Icon}
      />
      Revoked and expired
      <span className="text-fg-3 tabular font-normal">{tokens.length}</span>
    </CollapsibleTrigger>
    <CollapsibleContent>
      <SettingsPanel className="mt-2 overflow-x-auto">
        <TokenTable
          caption="Revoked and expired API tokens"
          endHeading="Ended"
          now={now}
          tokens={tokens}
        />
      </SettingsPanel>
    </CollapsibleContent>
  </Collapsible>
);

/** The member's tokens: the ones that work, then the ones that ended. */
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
  const live = tokens.filter((token) => isLiveToken(token, now));
  const ended = tokens.filter((token) => !isLiveToken(token, now));
  return (
    <>
      {live.length === 0 ? (
        <SettingsPanel>
          <EmptyState
            description="A token lets Claude Code, Cursor or any other MCP client use this workspace as you. Create one, then connect a client with it."
            icon={Key01Icon}
            title={
              ended.length === 0 ? "No API tokens yet" : "No active API tokens"
            }
          >
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <CreateTokenButton />
              <Button asChild size="sm" variant="secondary">
                <Link to="/settings/mcp-server">
                  See how clients connect
                  <Icon icon={ArrowRight02Icon} />
                </Link>
              </Button>
            </div>
          </EmptyState>
        </SettingsPanel>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <p className="text-fg-2 tabular text-sm">
              {live.length === 1
                ? "1 active token"
                : `${live.length} active tokens`}
            </p>
            <div className="ml-auto">
              <CreateTokenButton />
            </div>
          </div>
          <SettingsPanel className="overflow-x-auto">
            <TokenTable
              caption="Active API tokens"
              endHeading="Expires"
              now={now}
              tokens={live}
            />
          </SettingsPanel>
        </>
      )}
      {ended.length > 0 ? <InactiveTokens now={now} tokens={ended} /> : null}
    </>
  );
};
