import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { confirmMatches } from "@handoff/backend/convex/appLifecycleModel";
import type { AppAccent, AppIcon } from "@handoff/backend/convex/appModel";
import {
  APP_ACCENTS,
  APP_ICONS,
  APP_NAME_MAX,
} from "@handoff/backend/convex/appModel";
import {
  Archive02Icon,
  Copy01Icon,
  Delete02Icon,
  Download04Icon,
  MoreHorizontalIcon,
  PaintBoardIcon,
  PencilEdit02Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useConvex, useMutation } from "convex/react";
import type { ChangeEvent, FormEvent, MouseEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import {
  APP_ICON_GLYPHS,
  AppIconTile,
  accentVar,
} from "#/components/apps/app-icon.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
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
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#/components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import type { ExportCollection, ExportRecord } from "#/lib/app-lifecycle.ts";
import {
  deleteLine,
  exportDownload,
  pausedLine,
  useAppGone,
} from "#/lib/app-lifecycle.ts";
import { saveDownload } from "#/lib/artifacts.ts";
import { threadErrorMessage } from "#/lib/threads.ts";

// Managing an app (DESIGN.md 5.15 dialogs, 5.19 toasts): the ⋯ menu on an
// Apps card and in the app's own header. Rename, Change icon, Duplicate,
// Export data (JSON, or CSV per collection), Archive (Undo in the toast) or
// Restore, and Delete, which names the app and how much it holds, asks for
// its name to be typed past 100 records, and says which routines pause
// and which apps sharing its records lose them. packages/backend/convex/
// appLifecycle.ts does the work.

const EXPORT_PAGE = 500;

interface ExportPage {
  continueCursor: string;
  isDone: boolean;
  page: ExportRecord[];
}

export interface ManagedApp {
  _id: Id<"artifacts">;
  app?: { accent: string; icon: string };
  title: string;
}

const useSummary = (artifactId: Id<"artifacts">, enabled: boolean) => {
  const { data } = useQuery({
    ...convexQuery(api.appLifecycle.summary, enabled ? { artifactId } : "skip"),
    enabled,
  });
  return data ?? null;
};

// ---- Rename ----------------------------------------------------------------------

const RenameDialog = ({
  app,
  onOpenChange,
  open,
}: {
  app: ManagedApp;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const rename = useMutation(api.appLifecycle.rename);
  const [title, setTitle] = useState(app.title);
  const [pending, setPending] = useState(false);
  const inputId = useId();
  const onTitle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
    []
  );
  const cancel = useCallback(() => onOpenChange(false), [onOpenChange]);
  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      setPending(true);
      try {
        await rename({ artifactId: app._id, title });
        toast.success(`Renamed to ${title.trim()}`);
        onOpenChange(false);
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't rename the app."));
      } finally {
        setPending(false);
      }
    },
    [app._id, onOpenChange, rename, title]
  );
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(420px,calc(100%-2rem))] gap-0 p-0">
        <form className="flex flex-col" data-app-rename onSubmit={submit}>
          <div className="flex flex-col gap-1 px-4 pt-3.5 pr-12">
            <DialogTitle>Rename app</DialogTitle>
            <DialogDescription>
              Everyone in the workspace sees the new name. Its agents do too.
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-1.5 px-4 py-3.5">
            <label className="text-sm font-medium" htmlFor={inputId}>
              Name
            </label>
            <Input
              autoFocus
              id={inputId}
              maxLength={APP_NAME_MAX}
              onChange={onTitle}
              value={title}
            />
          </div>
          <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
            <Button onClick={cancel} type="button" variant="secondary">
              Cancel
            </Button>
            <Button disabled={pending || !title.trim()} type="submit">
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

// ---- Icon ------------------------------------------------------------------------

const IconDialog = ({
  app,
  onOpenChange,
  open,
}: {
  app: ManagedApp;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const setIcon = useMutation(api.appLifecycle.setIcon);
  const [icon, setChosenIcon] = useState<string>(app.app?.icon ?? "sparkles");
  const [accent, setAccent] = useState<string>(app.app?.accent ?? "brand");
  const [pending, setPending] = useState(false);
  const cancel = useCallback(() => onOpenChange(false), [onOpenChange]);
  const pickAccent = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    setAccent(event.currentTarget.dataset.value ?? "brand");
  }, []);
  const pickIcon = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    setChosenIcon(event.currentTarget.dataset.value ?? "sparkles");
  }, []);
  const save = useCallback(async () => {
    setPending(true);
    try {
      await setIcon({ artifactId: app._id, icon, accent });
      toast.success("Icon changed");
      onOpenChange(false);
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't change the icon."));
    } finally {
      setPending(false);
    }
  }, [accent, app._id, icon, onOpenChange, setIcon]);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-[min(560px,calc(100%-2rem))] gap-0 p-0">
        <div className="flex items-center gap-3 px-4 pt-3.5 pr-12">
          <AppIconTile accent={accent} icon={icon} />
          <div className="flex flex-col gap-0.5">
            <DialogTitle>Change icon</DialogTitle>
            <DialogDescription>{app.title}</DialogDescription>
          </div>
        </div>
        <div
          className="flex max-h-[60vh] flex-col gap-3.5 overflow-y-auto px-4 py-3.5"
          data-app-icon-picker
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="text-fg-3 mb-2 text-xs font-semibold tracking-[0.06em] uppercase">
              Colour
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {APP_ACCENTS.map((each: AppAccent) => (
                <button
                  aria-label={each}
                  aria-pressed={accent === each}
                  className={cn(
                    "size-6 rounded-full border-2 border-transparent transition-shadow outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
                    accent === each && "border-foreground"
                  )}
                  data-value={each}
                  key={each}
                  onClick={pickAccent}
                  style={{ background: accentVar(each) }}
                  type="button"
                />
              ))}
            </div>
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-fg-3 mb-2 text-xs font-semibold tracking-[0.06em] uppercase">
              Icon
            </legend>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1">
              {APP_ICONS.map((each: AppIcon) => (
                <button
                  aria-label={each}
                  aria-pressed={icon === each}
                  className={cn(
                    "text-fg-2 hover:bg-surface-2 grid size-9 place-items-center rounded-md outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]",
                    icon === each &&
                      "bg-brand-soft text-brand shadow-[0_0_0_1px_var(--brand-line)]"
                  )}
                  data-icon={each}
                  data-value={each}
                  key={each}
                  onClick={pickIcon}
                  type="button"
                >
                  <Icon className="size-4" icon={APP_ICON_GLYPHS[each]} />
                </button>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
          <Button onClick={cancel} variant="secondary">
            Cancel
          </Button>
          <Button disabled={pending} onClick={save}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

// ---- Delete ----------------------------------------------------------------------

const ForgetRow = ({
  checked,
  id,
  label,
  onToggle,
}: {
  checked: boolean;
  id: string;
  label: string;
  onToggle: (id: string, checked: boolean) => void;
}) => {
  const change = useCallback(
    (next: boolean | "indeterminate") => onToggle(id, next === true),
    [id, onToggle]
  );
  return (
    <label className="flex items-start gap-2" htmlFor={`forget-${id}`}>
      <Checkbox
        checked={checked}
        id={`forget-${id}`}
        onCheckedChange={change}
      />
      <span>
        Also forget the connection to{" "}
        <span className="font-medium">{label}</span> on this computer. No other
        app uses it.
      </span>
    </label>
  );
};

const DeleteDialog = ({
  app,
  onDeleted,
  onOpenChange,
  open,
}: {
  app: ManagedApp;
  onDeleted?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const summary = useSummary(app._id, open);
  const remove = useMutation(api.appLifecycle.remove);
  const [typed, setTyped] = useState("");
  const [forget, setForget] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const inputId = useId();
  const change = useCallback(
    (next: boolean) => {
      if (!(next || pending)) {
        setTyped("");
        onOpenChange(false);
      }
    },
    [onOpenChange, pending]
  );
  const onTyped = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setTyped(event.target.value),
    []
  );
  const toggleForget = useCallback((id: string, checked: boolean) => {
    setForget((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);
  const title = summary?.title ?? app.title;
  const confirmed =
    summary !== null &&
    (!summary.typedConfirm || confirmMatches(typed, summary.title));
  const run = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      setPending(true);
      try {
        const forgetDatabases = (summary?.databases ?? [])
          .filter((each) => forget.has(each._id))
          .map((each) => each._id);
        await remove({
          artifactId: app._id,
          ...(summary?.typedConfirm ? { confirm: typed } : {}),
          ...(forgetDatabases.length > 0 ? { forgetDatabases } : {}),
        });
        toast.success(`Deleted ${title}`);
        onOpenChange(false);
        onDeleted?.();
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't delete the app."));
      } finally {
        setPending(false);
      }
    },
    [app._id, forget, onDeleted, onOpenChange, remove, summary, title, typed]
  );
  const paused = pausedLine(summary?.routines.map((each) => each.name) ?? []);
  const forgettable = (summary?.databases ?? []).filter(
    (each) => !each.usedElsewhere
  );
  let action = "Delete app";
  if (pending) {
    action = "Deleting…";
  } else if (summary === null) {
    action = "Checking…";
  }
  return (
    <AlertDialog onOpenChange={change} open={open}>
      <AlertDialogContent data-app-delete-dialog>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {title}?</AlertDialogTitle>
          <AlertDialogDescription data-app-delete-line>
            {summary
              ? deleteLine(summary.records, summary.versions)
              : "Checking what it holds…"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {summary ? (
          <div className="flex flex-col gap-2.5 text-sm">
            {paused ? <p className="text-fg-2">{paused}</p> : null}
            {summary.linkedFrom.length > 0 ? (
              <p className="text-fg-2">
                {summary.linkedFrom.map((each) => each.title).join(", ")}{" "}
                {summary.linkedFrom.length === 1 ? "shares" : "share"} its
                records and will show them as empty.
              </p>
            ) : null}
            {forgettable.map((each) => (
              <ForgetRow
                checked={forget.has(each._id)}
                id={each._id}
                key={each._id}
                label={each.label}
                onToggle={toggleForget}
              />
            ))}
            {summary.typedConfirm ? (
              <div className="flex flex-col gap-1.5">
                <label className="text-fg-2" htmlFor={inputId}>
                  Type{" "}
                  <span className="text-foreground font-medium">
                    {summary.title}
                  </span>{" "}
                  to confirm.
                </label>
                <Input
                  autoComplete="off"
                  data-app-delete-confirm
                  id={inputId}
                  onChange={onTyped}
                  value={typed}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            data-app-delete-submit
            disabled={pending || !confirmed}
            onClick={run}
          >
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

// ---- Export ----------------------------------------------------------------------

const useExport = (app: ManagedApp) => {
  const convex = useConvex();
  return useCallback(
    async (
      format: "csv" | "json",
      collections: readonly ExportCollection[],
      collection?: string
    ) => {
      const id = toast.loading(`Exporting ${app.title}…`);
      try {
        const records: ExportRecord[] = [];
        let cursor: string | null = null;
        let done = false;
        while (!done) {
          // biome-ignore lint/performance/noAwaitInLoops: one page after another.
          const page: ExportPage = await convex.query(
            api.appLifecycle.exportPage,
            {
              artifactId: app._id,
              paginationOpts: { cursor, numItems: EXPORT_PAGE },
            }
          );
          records.push(...page.page);
          cursor = page.continueCursor;
          done = page.isDone;
        }
        saveDownload(
          exportDownload({
            appId: app._id,
            title: app.title,
            collections,
            records,
            format,
            ...(collection ? { collection } : {}),
          })
        );
        toast.success(
          `Exported ${records.length.toLocaleString()} record${records.length === 1 ? "" : "s"}`,
          { id }
        );
      } catch (error) {
        toast.error(threadErrorMessage(error, "Couldn't export the app."), {
          id,
        });
      }
    },
    [app._id, app.title, convex]
  );
};

type RunExport = (
  format: "csv" | "json",
  collections: readonly ExportCollection[],
  collection?: string
) => Promise<void>;

const ExportItem = ({
  collection,
  collections,
  format,
  label,
  run,
}: {
  collection?: string;
  collections: readonly ExportCollection[];
  format: "csv" | "json";
  label: string;
  run: RunExport;
}) => {
  const select = useCallback(() => {
    run(format, collections, collection).catch(() => undefined);
  }, [collection, collections, format, run]);
  return (
    <DropdownMenuItem
      data-app-export={collection ? `csv:${collection}` : format}
      onSelect={select}
    >
      {label}
    </DropdownMenuItem>
  );
};

const ExportItems = ({
  app,
  collections,
}: {
  app: ManagedApp;
  collections: readonly ExportCollection[] | null;
}) => {
  const run = useExport(app);
  if (collections === null) {
    return <DropdownMenuItem disabled>Loading…</DropdownMenuItem>;
  }
  const own = collections.filter((each) => !each.linked);
  return (
    <>
      <ExportItem
        collections={collections}
        format="json"
        label="Everything (.json)"
        run={run}
      />
      {own.map((each) => (
        <ExportItem
          collection={each.name}
          collections={collections}
          format="csv"
          key={each.name}
          label={own.length > 1 ? `${each.label} (.csv)` : "Spreadsheet (.csv)"}
          run={run}
        />
      ))}
    </>
  );
};

// ---- The menu --------------------------------------------------------------------

type Open = "rename" | "icon" | "delete" | null;

/**
 * The ⋯ menu for an app. `archived`: offers Restore and "Delete forever"
 * instead of Archive. `onDeleted` / `onArchived`: where to go after (the
 * app's page goes back to Apps).
 */
export const AppActionsMenu = ({
  app,
  archived = false,
  className,
  onArchived,
  onDeleted,
}: {
  app: ManagedApp;
  archived?: boolean;
  className?: string;
  onArchived?: () => void;
  onDeleted?: () => void;
}) => {
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const summary = useSummary(app._id, menuOpen);
  const duplicateMutation = useMutation(api.appLifecycle.duplicate);
  const archiveMutation = useMutation(api.appLifecycle.archive);
  const restoreMutation = useMutation(api.appLifecycle.restore);
  const close = useCallback((next: boolean) => {
    if (!next) {
      setOpen(null);
    }
  }, []);
  const openRename = useCallback(() => setOpen("rename"), []);
  const openIcon = useCallback(() => setOpen("icon"), []);
  const openDelete = useCallback(() => setOpen("delete"), []);
  const deleteLabel = archived ? "Delete forever…" : "Delete…";

  const restore = useCallback(async () => {
    try {
      await restoreMutation({ artifactId: app._id });
      toast.success(`Restored ${app.title}`);
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't restore the app."));
    }
  }, [app._id, app.title, restoreMutation]);

  const archive = useCallback(async () => {
    try {
      await archiveMutation({ artifactId: app._id });
      toast.success(`Archived ${app.title}`, {
        description: "Find it under Apps › Archived.",
        action: {
          label: "Undo",
          onClick: () => {
            restoreMutation({ artifactId: app._id }).catch(() =>
              toast.error("Couldn't put it back. Restore it from Archived.")
            );
          },
        },
      });
      onArchived?.();
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't archive the app."));
    }
  }, [app._id, app.title, archiveMutation, onArchived, restoreMutation]);

  const duplicate = useCallback(async () => {
    try {
      const copy = await duplicateMutation({ artifactId: app._id });
      toast.success(`Made ${copy.title}`, {
        action: {
          label: "Open",
          onClick: () => {
            navigate({
              to: "/artifacts/$artifactId",
              params: { artifactId: copy.artifactId },
            }).catch(() => undefined);
          },
        },
      });
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't duplicate the app."));
    }
  }, [app._id, duplicateMutation, navigate]);

  return (
    <>
      <DropdownMenu onOpenChange={setMenuOpen} open={menuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={`Manage ${app.title}`}
            className={className}
            data-app-menu
            size="icon-sm"
            variant="ghost"
          >
            <Icon icon={MoreHorizontalIcon} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[200px]">
          {archived ? null : (
            <>
              <DropdownMenuItem data-app-action="rename" onSelect={openRename}>
                <Icon icon={PencilEdit02Icon} />
                Rename…
              </DropdownMenuItem>
              <DropdownMenuItem data-app-action="icon" onSelect={openIcon}>
                <Icon icon={PaintBoardIcon} />
                Change icon…
              </DropdownMenuItem>
              <DropdownMenuItem
                data-app-action="duplicate"
                onSelect={duplicate}
              >
                <Icon icon={Copy01Icon} />
                Duplicate
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-app-action="export">
              <Icon icon={Download04Icon} />
              Export data
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <ExportItems
                app={app}
                collections={summary?.collections ?? null}
              />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {archived ? (
            <DropdownMenuItem data-app-action="restore" onSelect={restore}>
              <Icon icon={Undo02Icon} />
              Restore
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem data-app-action="archive" onSelect={archive}>
              <Icon icon={Archive02Icon} />
              Archive
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-app-action="delete"
            onSelect={openDelete}
            variant="destructive"
          >
            <Icon icon={Delete02Icon} />
            {deleteLabel}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "rename" ? (
        <RenameDialog app={app} onOpenChange={close} open />
      ) : null}
      {open === "icon" ? (
        <IconDialog app={app} onOpenChange={close} open />
      ) : null}
      <DeleteDialog
        app={app}
        onDeleted={onDeleted}
        onOpenChange={close}
        open={open === "delete"}
      />
    </>
  );
};

// ---- On the app's own page and panel -------------------------------------------------

/** The menu in an app's header: after a delete, the page goes to Apps and the panel closes. */
export const AppHeaderMenu = ({
  app,
  onClose,
}: {
  app: ManagedApp;
  onClose?: () => void;
}) => {
  const navigate = useNavigate();
  const gone = useAppGone(app._id);
  const onDeleted = useCallback(() => {
    if (onClose) {
      onClose();
      return;
    }
    navigate({ to: "/apps" }).catch(() => undefined);
  }, [navigate, onClose]);
  return (
    <AppActionsMenu
      app={app}
      archived={gone?.status === "archived"}
      onDeleted={onDeleted}
    />
  );
};

/** Under an archived app's header: it's hidden from Apps; Restore brings it back. */
export const ArchivedNotice = ({ app }: { app: ManagedApp }) => {
  const gone = useAppGone(app._id);
  const restore = useMutation(api.appLifecycle.restore);
  const [pending, setPending] = useState(false);
  const run = useCallback(async () => {
    setPending(true);
    try {
      await restore({ artifactId: app._id });
      toast.success(`Restored ${app.title}`);
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't restore the app."));
    } finally {
      setPending(false);
    }
  }, [app._id, app.title, restore]);
  if (gone?.status !== "archived") {
    return null;
  }
  return (
    <div
      className="bg-amber-soft flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm"
      data-app-archived-notice
      role="status"
    >
      <Icon className="text-amber size-4" icon={Archive02Icon} />
      <span className="min-w-0 flex-1">
        This app is archived. It's hidden from Apps and agents' lists; its
        records are kept.
      </span>
      <Button disabled={pending} onClick={run} size="sm" variant="secondary">
        Restore
      </Button>
    </div>
  );
};

const dateOf = (at: number): string =>
  new Date(at).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/**
 * Where an app was (a chat's chip, a link, a routine): "This app was
 * deleted" when it was, else `fallback` (gone for another reason, or never
 * visible to this person).
 */
export const AppGoneState = ({
  artifactId,
  fallback,
}: {
  artifactId: string;
  fallback: ReactNode;
}) => {
  const gone = useAppGone(artifactId);
  if (gone?.status !== "deleted") {
    return fallback;
  }
  const who = gone.byYou
    ? "You deleted it"
    : "Someone in the workspace deleted it";
  return (
    <div data-app-deleted-state>
      <EmptyState
        description={`${who} on ${dateOf(gone.deletedAt)}, with its records. Chats and routines that mention it keep working.`}
        icon={Delete02Icon}
        title={`${gone.title} was deleted`}
      >
        <Button asChild size="sm" variant="secondary">
          <Link to="/apps">Go to Apps</Link>
        </Button>
      </EmptyState>
    </div>
  );
};
