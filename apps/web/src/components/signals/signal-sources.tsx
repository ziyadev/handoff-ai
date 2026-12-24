import {
  Add01Icon,
  Alert02Icon,
  AlertCircleIcon,
  ConnectIcon,
  Delete02Icon,
  Key01Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  ReloadIcon,
  SentIcon,
} from "@hugeicons/core-free-icons";
import type { MouseEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "#/components/empty-state.tsx";
import { CopyButton } from "#/components/harnesses/connect-steps.tsx";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import {
  AddSourceDialog,
  SOURCE_DIALOG_CLASS,
  SourceCredentials,
  secretLockProps,
} from "#/components/signals/add-source-dialog.tsx";
import { SourceIcon } from "#/components/signals/signal-parts.tsx";
import {
  SetupSteps,
  VendorSecretForm,
} from "#/components/signals/source-setup.tsx";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { useAskOrRun } from "#/lib/confirm-delete.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { CreatedSource, SignalSourceView } from "#/lib/signals.ts";
import {
  formatAgo,
  senderName,
  signalErrorMessage,
  sourceKindInfo,
  sourceLabel,
  sourceStatusInfo,
  useCanManageSignals,
  useLocalOnly,
  useNow,
  useRemoveSource,
  useRotateSourceSecret,
  useSendTestEvent,
  useSetSourceStatus,
  useSignalSources,
} from "#/lib/signals.ts";

// Signals > Sources: where signals come from. Any member sees the list;
// `signal:manage` adds, pauses, rotates and removes (docs/signals-design.md).

const setupModeLabel = {
  manual: "Set up by hand",
  auto: "Auto-setup",
  app: "GitHub App",
} as const;

const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 299;

// ---- Row actions ---------------------------------------------------------------------

const useSendTest = (source: SignalSourceView) => {
  const send = useSendTestEvent();
  const [pending, setPending] = useState(false);
  const run = useCallback(async () => {
    setPending(true);
    try {
      const result = await send({ id: source._id });
      if (result.status >= HTTP_OK_MIN && result.status <= HTTP_OK_MAX) {
        toast.success(
          source.status === "paused"
            ? "Delivered, but the source is paused so it was dropped."
            : "Test event delivered. It shows up in the feed."
        );
      } else {
        toast.error(`Test event failed (HTTP ${result.status}).`);
      }
    } catch (error) {
      toast.error(
        signalErrorMessage(error, "Couldn't send a test event. Try again.")
      );
    } finally {
      setPending(false);
    }
  }, [send, source._id, source.status]);
  return { run, pending };
};

/** Removes the source and reports the outcome; resolves `true` on success. */
const useRemoveNow = (source: SignalSourceView) => {
  const remove = useRemoveSource();
  return useCallback(async () => {
    try {
      await remove({ id: source._id });
      toast.success(`Removed ${source.name}`);
      return true;
    } catch (error) {
      toast.error(
        signalErrorMessage(error, "Couldn't remove the source. Try again.")
      );
      return false;
    }
  }, [remove, source._id, source.name]);
};

const RemoveSourceDialog = ({
  source,
  open,
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  source: SignalSourceView;
}) => {
  const removeNow = useRemoveNow(source);
  const [pending, setPending] = useState(false);
  const confirm = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      setPending(true);
      const removed = await removeNow();
      setPending(false);
      if (removed) {
        onOpenChange(false);
      }
    },
    [onOpenChange, removeNow]
  );
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {source.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Deliveries to its URL stop working, and its signals and events are
            deleted.
            {source.setup.mode === "auto"
              ? ` Handoff also removes the webhook it created in ${sourceLabel(source.kind)}.`
              : null}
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

/** Confirms a rotation, then shows the new secret once. */
const RotateSecretDialog = ({
  source,
  open,
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  source: SignalSourceView;
}) => {
  const rotate = useRotateSourceSecret();
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<CreatedSource | null>(null);
  const change = useCallback(
    (next: boolean) => {
      onOpenChange(next);
      if (!next) {
        setCreated(null);
      }
    },
    [onOpenChange]
  );
  const close = useCallback(() => change(false), [change]);
  const confirm = useCallback(async () => {
    setPending(true);
    try {
      setCreated(await rotate({ id: source._id }));
      toast.success("Secret rotated. The old one stopped working.");
    } catch (error) {
      toast.error(
        signalErrorMessage(error, "Couldn't rotate the secret. Try again.")
      );
    } finally {
      setPending(false);
    }
  }, [rotate, source._id]);
  return (
    <Dialog onOpenChange={change} open={open}>
      <DialogContent
        className={SOURCE_DIALOG_CLASS}
        {...secretLockProps(Boolean(created))}
      >
        <DialogHeader className="px-4 pt-3.5 text-left">
          <DialogTitle>
            {created ? "New secret" : `Rotate the secret of ${source.name}?`}
          </DialogTitle>
          <DialogDescription>
            {created
              ? "Copy it now. It won't be shown again."
              : `The current secret stops working right away. Update it in ${senderName(source.kind)} after rotating.`}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <div className="flex min-h-0 flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
            <SourceCredentials
              kind={source.kind}
              secret={created.secret}
              showVendorForm={false}
              sourceId={source._id}
              url={created.url}
            />
          </div>
        ) : null}
        <DialogFooter className="border-t px-4 py-3">
          {created ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <>
              <Button disabled={pending} onClick={close} variant="secondary">
                Cancel
              </Button>
              <Button disabled={pending} onClick={confirm}>
                {pending ? <Spinner /> : null}
                Rotate secret
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const SourceMenu = ({ source }: { source: SignalSourceView }) => {
  const setStatus = useSetSourceStatus();
  const [removing, setRemoving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const paused = source.status === "paused";
  const canRotate =
    source.setup.mode === "manual" &&
    sourceKindInfo[source.kind].secret === "ours";
  const canToggle = source.status === "active" || paused;
  const toggle = useCallback(async () => {
    try {
      await setStatus({ id: source._id, status: paused ? "active" : "paused" });
      toast(
        paused
          ? `Resumed ${source.name}`
          : `Paused ${source.name}. Deliveries are dropped until you resume.`
      );
    } catch (error) {
      toast.error(
        signalErrorMessage(error, "Couldn't update the source. Try again.")
      );
    }
  }, [paused, setStatus, source._id, source.name]);
  const removeNow = useRemoveNow(source);
  const askRemove = useCallback(() => setRemoving(true), []);
  const openRemove = useAskOrRun(askRemove, removeNow);
  const openRotate = useCallback(() => setRotating(true), []);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={`More actions for ${source.name}`}
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={MoreHorizontalIcon} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canToggle ? (
            <DropdownMenuItem onSelect={toggle}>
              {paused ? <Icon icon={PlayIcon} /> : <Icon icon={PauseIcon} />}
              {paused ? "Resume" : "Pause"}
            </DropdownMenuItem>
          ) : null}
          {canRotate ? (
            <DropdownMenuItem onSelect={openRotate}>
              <Icon icon={ReloadIcon} />
              Rotate secret
            </DropdownMenuItem>
          ) : null}
          {canToggle || canRotate ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem onSelect={openRemove} variant="destructive">
            <Icon icon={Delete02Icon} />
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RemoveSourceDialog
        onOpenChange={setRemoving}
        open={removing}
        source={source}
      />
      <RotateSecretDialog
        onOpenChange={setRotating}
        open={rotating}
        source={source}
      />
    </>
  );
};

// ---- Row ------------------------------------------------------------------------------------

const SourceRow = ({
  source,
  canManage,
  now,
}: {
  canManage: boolean;
  now: number;
  source: SignalSourceView;
}) => {
  const status = sourceStatusInfo[source.status];
  const { run, pending } = useSendTest(source);
  const [stepsOpen, setStepsOpen] = useState(source.status === "needs-setup");
  const needsVendorSecret =
    source.status === "needs-setup" &&
    sourceKindInfo[source.kind].secret === "vendor";
  const canTest = canManage && source.status !== "needs-setup";
  return (
    <li className="border-divider flex flex-col gap-2.5 border-t px-3.5 py-3 first:border-t-0 max-sm:px-3">
      <div className="flex min-w-0 items-start gap-3">
        <SourceIcon kind={source.kind} />
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-base font-[450]">{source.name}</span>
            <Badge variant={status.variant}>{status.label}</Badge>
          </p>
          <p className="text-fg-3 mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
            <span>{sourceLabel(source.kind)}</span>
            <span aria-hidden="true">·</span>
            <span>{setupModeLabel[source.setup.mode]}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {source.lastEventAt
                ? `Last event ${formatAgo(source.lastEventAt, now)}`
                : "No events yet"}
            </span>
            {source.secretHint ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono text-[12px]">
                  <Icon
                    aria-hidden="true"
                    className="size-3"
                    icon={Key01Icon}
                  />
                  <span className="sr-only">Secret ending in</span>
                  ••••{source.secretHint}
                </span>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {canTest ? (
            <Button
              disabled={pending}
              onClick={run}
              size="sm"
              variant="secondary"
            >
              {pending ? <Spinner /> : <Icon icon={SentIcon} />}
              <span className="max-sm:sr-only">Send test event</span>
            </Button>
          ) : null}
          {canManage ? <SourceMenu source={source} /> : null}
        </div>
      </div>

      {source.setup.error ? (
        <p
          className="text-red flex items-start gap-1 pl-[38px] text-xs"
          role="alert"
        >
          <Icon
            aria-hidden="true"
            className="mt-px size-3 shrink-0"
            icon={AlertCircleIcon}
          />
          {source.setup.error}
        </p>
      ) : null}

      {source.url ? (
        <div className="flex min-w-0 items-center gap-2 pl-[38px] max-sm:pl-0">
          <code className="bg-sunken text-fg-2 min-w-0 flex-1 truncate rounded-md border px-2.5 py-1 font-mono text-xs">
            {source.url}
          </code>
          <CopyButton label="Copy URL" text={source.url} />
        </div>
      ) : null}

      {canManage && needsVendorSecret ? (
        <div className="pl-[38px] max-sm:pl-0">
          <VendorSecretForm kind={source.kind} sourceId={source._id} />
        </div>
      ) : null}

      {source.setup.mode === "auto" ? null : (
        <Collapsible
          className="pl-[38px] max-sm:pl-0"
          onOpenChange={setStepsOpen}
          open={stepsOpen}
        >
          <CollapsibleTrigger asChild>
            <button
              className="text-fg-3 hover:text-foreground text-xs underline-offset-3 hover:underline"
              type="button"
            >
              {stepsOpen ? "Hide setup steps" : "Setup steps"}
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <SetupSteps kind={source.kind} url={source.url} />
          </CollapsibleContent>
        </Collapsible>
      )}
    </li>
  );
};

// ---- List -------------------------------------------------------------------------------------

const SourcesSkeleton = () => (
  <ul
    aria-label="Loading sources"
    className="overflow-hidden rounded-xl border"
  >
    {["a", "b"].map((key) => (
      <li
        className="border-divider flex h-[68px] items-center gap-3 border-t px-3.5 first:border-t-0"
        key={key}
      >
        <Skeleton className="size-[28px] rounded-md" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="rounded-pill h-3.5 w-40" />
          <Skeleton className="rounded-pill h-3 w-64 max-w-[70%]" />
        </div>
      </li>
    ))}
  </ul>
);

const LocalOnlyBanner = () => (
  <Alert className="mb-3 items-start" variant="warn">
    <Icon className="mt-0.5" icon={Alert02Icon} />
    <AlertDescription className="text-fg-2 leading-[1.5]">
      <span className="text-foreground font-medium">
        Vendors can&rsquo;t reach localhost.
      </span>{" "}
      These URLs only work from this machine (curl, scripts, &ldquo;Send test
      event&rdquo;).{" "}
      {IS_DESKTOP ? (
        "Auto-setup is off in the desktop app."
      ) : (
        <>
          Run <code className="font-mono text-xs">bun run dev --tunnel</code>{" "}
          for a public URL; auto-setup is off until then.
        </>
      )}
    </AlertDescription>
  </Alert>
);

export const SignalSources = () => {
  const { sources, isPending } = useSignalSources();
  const canManage = useCanManageSignals();
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const startAdding = useCallback(() => setAdding(true), []);
  const localOnly = useLocalOnly();

  const body = () => {
    if (isPending) {
      return <SourcesSkeleton />;
    }
    if (sources.length === 0) {
      return (
        <div className="rounded-xl border">
          <EmptyState
            description={
              canManage
                ? `Add a webhook or connect PostHog, Sentry, ${IS_DESKTOP ? "" : "GitHub, "}Vercel, Linear or Grafana. Their alerts become signals.`
                : "An admin can connect webhooks and vendors here. Their alerts become signals."
            }
            icon={ConnectIcon}
            title="No sources yet"
          >
            {canManage ? (
              <Button onClick={startAdding} size="sm">
                <Icon icon={Add01Icon} />
                Add source
              </Button>
            ) : null}
          </EmptyState>
        </div>
      );
    }
    return (
      <ul
        aria-label="Signal sources"
        className="overflow-hidden rounded-xl border"
      >
        {sources.map((source) => (
          <SourceRow
            canManage={canManage}
            key={source._id}
            now={now}
            source={source}
          />
        ))}
      </ul>
    );
  };

  return (
    <section aria-label="Sources">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="text-fg-2 min-w-0 flex-1 text-sm">
          Each source has its own URL and secret. Deliveries are verified,
          deduplicated and grouped into signals.
        </p>
        {canManage && sources.length > 0 ? (
          <Button onClick={startAdding} size="sm">
            <Icon icon={Add01Icon} />
            Add source
          </Button>
        ) : null}
      </div>
      {localOnly && !isPending ? <LocalOnlyBanner /> : null}
      {body()}
      {canManage ? (
        <AddSourceDialog
          localOnly={localOnly}
          onOpenChange={setAdding}
          open={adding}
          sources={sources}
        />
      ) : null}
    </section>
  );
};
