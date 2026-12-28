import { api } from "@handoff/backend/convex/_generated/api";
import {
  Delete02Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilEdit02Icon,
  PlayIcon,
  UserSwitchIcon,
} from "@hugeicons/core-free-icons";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import type { MouseEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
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
import { Button, buttonVariants } from "#/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { RoutineRow } from "#/lib/routines.ts";
import { routineErrorMessage } from "#/lib/routines.ts";
import { threadParam } from "#/lib/threads.ts";

const RUNS_ON = IS_DESKTOP
  ? "Its runs keep using the AI agent logins on this computer."
  : "Its runs keep using the workspace's connected Claude account.";

// What a viewer may do to a routine (RoutineRow.canEdit / canManage /
// canTakeOver), as a row menu on /routines or header buttons on the detail
// page. Delete and take over ask first.

type Confirm = "delete" | "take-over" | null;

export const useRoutineActions = (
  routine: RoutineRow,
  onDeleted?: () => void
) => {
  const navigate = useNavigate();
  const runNowMutation = useMutation(api.routines.runNow);
  const setEnabled = useMutation(api.routines.setEnabled);
  const takeOverMutation = useMutation(api.routines.takeOver);
  const removeMutation = useMutation(api.routines.remove);
  const [pending, setPending] = useState(false);
  const routineId = routine._id;

  const runNow = useCallback(async () => {
    setPending(true);
    try {
      const { key } = await runNowMutation({ routineId });
      toast.success(`Started ${key}`, {
        description: routine.name,
        action: {
          label: "Open",
          onClick: () => {
            navigate({
              to: "/threads/$threadId",
              params: { threadId: threadParam(key) },
            });
          },
        },
      });
    } catch (error) {
      toast.error(
        routineErrorMessage(error, "Couldn't start a run. Try again.")
      );
    } finally {
      setPending(false);
    }
  }, [navigate, routine.name, routineId, runNowMutation]);

  const toggle = useCallback(
    async (enabled: boolean) => {
      setPending(true);
      try {
        await setEnabled({ routineId, enabled });
        const approving =
          enabled && routine.pauseReason === "awaiting_approval";
        const resumed = approving
          ? `Turned on ${routine.name}`
          : `Resumed ${routine.name}`;
        toast.success(enabled ? resumed : `Paused ${routine.name}`);
      } catch (error) {
        toast.error(
          routineErrorMessage(
            error,
            enabled
              ? "Couldn't resume the routine. Try again."
              : "Couldn't pause the routine. Try again."
          )
        );
      } finally {
        setPending(false);
      }
    },
    [routine.name, routine.pauseReason, routineId, setEnabled]
  );
  const pause = useCallback(() => toggle(false), [toggle]);
  const resume = useCallback(() => toggle(true), [toggle]);

  const takeOver = useCallback(async () => {
    try {
      await takeOverMutation({ routineId });
      toast.success(`You own ${routine.name} now`, {
        description: RUNS_ON,
      });
      return true;
    } catch (error) {
      toast.error(
        routineErrorMessage(error, "Couldn't take over the routine. Try again.")
      );
      return false;
    }
  }, [routine.name, routineId, takeOverMutation]);

  const remove = useCallback(async () => {
    try {
      await removeMutation({ routineId });
      toast.success(`Deleted ${routine.name}`);
      onDeleted?.();
      return true;
    } catch (error) {
      toast.error(
        routineErrorMessage(error, "Couldn't delete the routine. Try again.")
      );
      return false;
    }
  }, [onDeleted, removeMutation, routine.name, routineId]);

  return { pending, runNow, pause, resume, takeOver, remove };
};

/** Delete / take over confirmations (DESIGN.md 5.15 alert dialog). */
const ConfirmRoutineDialog = ({
  confirm,
  routine,
  onClose,
  onDelete,
  onTakeOver,
}: {
  confirm: Confirm;
  onClose: () => void;
  onDelete: () => Promise<boolean>;
  onTakeOver: () => Promise<boolean>;
  routine: RoutineRow;
}) => {
  const [pending, setPending] = useState(false);
  const change = useCallback(
    (open: boolean) => {
      if (!(open || pending)) {
        onClose();
      }
    },
    [onClose, pending]
  );
  const run = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      setPending(true);
      const ok = confirm === "delete" ? await onDelete() : await onTakeOver();
      setPending(false);
      if (ok) {
        onClose();
      }
    },
    [confirm, onClose, onDelete, onTakeOver]
  );
  const deleting = confirm === "delete";
  let actionLabel = deleting ? "Delete routine" : "Take over";
  if (pending) {
    actionLabel = "Working…";
  }
  return (
    <AlertDialog onOpenChange={change} open={confirm !== null}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {deleting
              ? `Delete ${routine.name}?`
              : `Take over ${routine.name}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {deleting
              ? "It stops running and its run history is deleted. Threads it already opened stay."
              : `You become its owner instead of ${routine.ownerName}. ${RUNS_ON}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={
              deleting ? undefined : buttonVariants({ variant: "default" })
            }
            disabled={pending}
            onClick={run}
          >
            {actionLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/** What the viewer may do, from the row's permission flags and status. */
const allowedActions = (routine: RoutineRow) => {
  const { canEdit, canManage, canTakeOver, status } = routine;
  const active = status === "active";
  return {
    run: canEdit,
    pause: canManage && active,
    resume: canEdit && !active,
    edit: canEdit,
    takeOver: canTakeOver,
    remove: canManage,
  };
};
type Allowed = ReturnType<typeof allowedActions>;

interface MenuProps {
  actions: ReturnType<typeof useRoutineActions>;
  allowed: Allowed;
  className?: string;
  /** Show run / pause / resume / edit in the menu (table rows). */
  full: boolean;
  onAskDelete: () => void;
  onAskTakeOver: () => void;
  onEdit: () => void;
  routineName: string;
}

const PrimaryMenuItems = ({
  actions,
  allowed,
  onEdit,
}: Pick<MenuProps, "actions" | "allowed" | "onEdit">) => (
  <>
    {allowed.run ? (
      <DropdownMenuItem disabled={actions.pending} onSelect={actions.runNow}>
        <Icon icon={PlayIcon} />
        Run now
      </DropdownMenuItem>
    ) : null}
    {allowed.pause ? (
      <DropdownMenuItem disabled={actions.pending} onSelect={actions.pause}>
        <Icon icon={PauseIcon} />
        Pause
      </DropdownMenuItem>
    ) : null}
    {allowed.resume ? (
      <DropdownMenuItem disabled={actions.pending} onSelect={actions.resume}>
        <Icon icon={PlayIcon} />
        Resume
      </DropdownMenuItem>
    ) : null}
    {allowed.edit ? (
      <DropdownMenuItem onSelect={onEdit}>
        <Icon icon={PencilEdit02Icon} />
        Edit
      </DropdownMenuItem>
    ) : null}
  </>
);

const hasPrimary = (allowed: Allowed) =>
  allowed.run || allowed.pause || allowed.resume || allowed.edit;

/** The "…" menu; null when it would be empty. */
const RoutineMenu = ({
  actions,
  allowed,
  className,
  full,
  onAskDelete,
  onAskTakeOver,
  onEdit,
  routineName,
}: MenuProps) => {
  const primary = full && hasPrimary(allowed);
  if (!(primary || allowed.takeOver || allowed.remove)) {
    return null;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={`Actions for ${routineName}`}
          className={className}
          size={full ? "icon-sm" : "icon"}
          variant={full ? "ghost" : "secondary"}
        >
          <Icon icon={MoreHorizontalIcon} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[200px]">
        {primary ? (
          <PrimaryMenuItems
            actions={actions}
            allowed={allowed}
            onEdit={onEdit}
          />
        ) : null}
        {allowed.takeOver ? (
          <DropdownMenuItem onSelect={onAskTakeOver}>
            <Icon icon={UserSwitchIcon} />
            Take over
          </DropdownMenuItem>
        ) : null}
        {allowed.remove && (primary || allowed.takeOver) ? (
          <DropdownMenuSeparator />
        ) : null}
        {allowed.remove ? (
          <DropdownMenuItem onSelect={onAskDelete} variant="destructive">
            <Icon icon={Delete02Icon} />
            Delete
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** Run now / Pause / Resume / Edit as buttons (detail page header). */
const HeaderButtons = ({
  actions,
  allowed,
  onEdit,
}: Pick<MenuProps, "actions" | "allowed" | "onEdit">) => (
  <>
    {allowed.run ? (
      <Button
        disabled={actions.pending}
        onClick={actions.runNow}
        variant="secondary"
      >
        <Icon icon={PlayIcon} />
        Run now
      </Button>
    ) : null}
    {allowed.pause ? (
      <Button
        disabled={actions.pending}
        onClick={actions.pause}
        variant="secondary"
      >
        <Icon icon={PauseIcon} />
        Pause
      </Button>
    ) : null}
    {allowed.resume ? (
      <Button
        disabled={actions.pending}
        onClick={actions.resume}
        variant="secondary"
      >
        <Icon icon={PlayIcon} />
        Resume
      </Button>
    ) : null}
    {allowed.edit ? (
      <Button onClick={onEdit} variant="secondary">
        <Icon icon={PencilEdit02Icon} />
        Edit
      </Button>
    ) : null}
  </>
);

interface RoutineActionsProps {
  /** Trigger classes for the row menu (e.g. stacking above a row link). */
  className?: string;
  /** `menu`: one "…" menu (table rows); `header`: buttons + a "…" menu. */
  layout: "menu" | "header";
  onDeleted?: () => void;
  onEdit: () => void;
  routine: RoutineRow;
}

export const RoutineActions = ({
  routine,
  layout,
  onEdit,
  onDeleted,
  className,
}: RoutineActionsProps) => {
  const actions = useRoutineActions(routine, onDeleted);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const closeConfirm = useCallback(() => setConfirm(null), []);
  const askDelete = useCallback(() => setConfirm("delete"), []);
  const askTakeOver = useCallback(() => setConfirm("take-over"), []);
  const allowed = allowedActions(routine);
  const full = layout === "menu";

  const menu = (
    <RoutineMenu
      actions={actions}
      allowed={allowed}
      className={className}
      full={full}
      onAskDelete={askDelete}
      onAskTakeOver={askTakeOver}
      onEdit={onEdit}
      routineName={routine.name}
    />
  );
  const dialog = (
    <ConfirmRoutineDialog
      confirm={confirm}
      onClose={closeConfirm}
      onDelete={actions.remove}
      onTakeOver={actions.takeOver}
      routine={routine}
    />
  );

  if (full) {
    return (
      <>
        {menu}
        {dialog}
      </>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <HeaderButtons actions={actions} allowed={allowed} onEdit={onEdit} />
      {menu}
      {dialog}
    </div>
  );
};

/** "Take over" on its own (the detail page's owner row). */
export const TakeOverButton = ({ routine }: { routine: RoutineRow }) => {
  const actions = useRoutineActions(routine);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const close = useCallback(() => setConfirm(null), []);
  const ask = useCallback(() => setConfirm("take-over"), []);
  return (
    <>
      <Button onClick={ask} size="sm" variant="secondary">
        <Icon icon={UserSwitchIcon} />
        Take over
      </Button>
      <ConfirmRoutineDialog
        confirm={confirm}
        onClose={close}
        onDelete={actions.remove}
        onTakeOver={actions.takeOver}
        routine={routine}
      />
    </>
  );
};

/** "Resume" on its own (the paused / error banner on the detail page). */
export const ResumeButton = ({ routine }: { routine: RoutineRow }) => {
  const actions = useRoutineActions(routine);
  return (
    <Button
      disabled={actions.pending}
      onClick={actions.resume}
      size="sm"
      variant="secondary"
    >
      <Icon icon={PlayIcon} />
      {routine.pauseReason === "awaiting_approval" ? "Turn on" : "Resume"}
    </Button>
  );
};
