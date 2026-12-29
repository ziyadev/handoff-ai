import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useConvex } from "convex/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import {
  UpdateCard,
  UpdateProgressLine,
  VersionPanel,
} from "#/components/sidebar/update-card.tsx";
import { workingNowQuery } from "#/components/teammates/teammate-data.ts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import {
  checkForUpdates,
  installWhenQuiet,
  installWhileAway,
  noteVersionSeen,
  readPresence,
  restartNotice,
  restartPlan,
  restartToUpdate,
  saveResumePoint,
  shouldAutoInstall,
  shouldFinishWaitingUpdate,
  sidebarUpdate,
  statusLine,
  takeResumePoint,
  useAppUpdate,
  useAutoInstall,
  whatsNew,
  workingLabel,
} from "#/lib/desktop-updates.ts";
import {
  confirmDropping,
  pendingSendCount,
  pendingSendsWarning,
  waitForSends,
} from "#/lib/pending-sends.ts";

// Desktop app updates in the sidebar footer. The app downloads updates on
// its own (apps/desktop/src-tauri/src/updater.rs); this shows the thin
// download line, then "Update ready · v…" with Restart to update, and the
// version with its status and What's new. Restarting never cuts an agent
// off: with agents working it asks, and "Update when they finish" restarts
// the moment they are done. With "Install updates automatically while
// you're away" (Settings > About & updates, on by default) it installs on
// its own only once the person has been away from the computer for 10
// minutes (the system's idle time, so playing a game or working in another
// app counts as being there), nothing fullscreen is in front and no agent
// is working. It installs silently, comes back in the tray when the window
// wasn't in front, and reopens the same screen.

/** How long a restart waits for unsent messages before asking. */
const RESTART_SEND_WAIT_MS = 5000;
/**
 * Restart to update with the working-agents count still unknown: how long
 * it waits for the count before asking instead (as if agents were working).
 */
const WORKING_COUNT_WAIT_MS = 5000;
/** How often a waiting update asks whether the person is away. */
const AWAY_CHECK_MS = 30_000;
/**
 * "Update when they finish", agents done: how often it looks for a moment
 * the person isn't using the computer.
 */
const QUIET_CHECK_MS = 10_000;
/** The version's "checked 2 min ago" stays current while the panel is open. */
const PANEL_TICK_MS = 30_000;

// ---- one restart at a time, wherever it was asked for ----------------------

interface RestartState {
  /** "2 agents are working" (or "Couldn't check your agents") is open. */
  asking: boolean;
  /**
   * What the card says about the last Restart to update while it waits or
   * after it couldn't go ahead (restartNotice); null when nothing to say.
   */
  notice: string | null;
  /** A button asked to restart; the footer decides how. */
  requested: boolean;
  restarting: boolean;
  /** Restart as soon as no agent is working. */
  waiting: boolean;
}

let restartState: RestartState = {
  asking: false,
  notice: null,
  requested: false,
  restarting: false,
  waiting: false,
};
const restartListeners = new Set<() => void>();

const setRestartState = (patch: Partial<RestartState>) => {
  restartState = { ...restartState, ...patch };
  for (const listener of restartListeners) {
    listener();
  }
};

const subscribeRestart = (listener: () => void) => {
  restartListeners.add(listener);
  return () => {
    restartListeners.delete(listener);
  };
};

const restartSnapshot = () => restartState;

export const useRestartState = (): RestartState =>
  useSyncExternalStore(subscribeRestart, restartSnapshot, restartSnapshot);

/** "Restart to update" anywhere (the card, Settings): the footer decides. */
export const requestUpdateRestart = () =>
  setRestartState({ notice: null, requested: true });

// ---- the controller --------------------------------------------------------

/**
 * Agents working right now in this workspace, once an update is ready
 * (`count` is `undefined` before that, and while loading). `failed`: the
 * count couldn't be read, so it stays unknown.
 */
const useWorkingAgents = (
  ready: boolean
): { count: number | undefined; failed: boolean } => {
  const { data, isError } = useQuery({ ...workingNowQuery, enabled: ready });
  return {
    count: ready ? data?.agents.length : undefined,
    failed: ready && isError && data === undefined,
  };
};

const useUpdateController = (ready: boolean, needsPermission: boolean) => {
  const convex = useConvex();
  const router = useRouter();
  const { count: working, failed: workingFailed } = useWorkingAgents(ready);
  const autoInstall = useAutoInstall();
  const state = useRestartState();

  /** Restart to update, or "Update when they finish": the person asked. */
  const restart = useCallback(async () => {
    const unsent = pendingSendCount(convex);
    setRestartState({
      asking: false,
      notice:
        unsent > 0 ? restartNotice({ kind: "sending", count: unsent }) : null,
      restarting: true,
    });
    const sent = await waitForSends(convex, RESTART_SEND_WAIT_MS);
    const count = pendingSendCount(convex);
    const keep =
      !sent &&
      count > 0 &&
      !confirmDropping(pendingSendsWarning(count, "restart"));
    if (keep) {
      setRestartState({
        notice: restartNotice({ kind: "kept", count }),
        restarting: false,
      });
      return;
    }
    saveResumePoint(router.state.location.href);
    const refused = await restartToUpdate();
    // Only reached when the install didn't take over: the card says why.
    setRestartState({
      notice: refused
        ? restartNotice({ kind: "refused", message: refused })
        : null,
      restarting: false,
      waiting: false,
    });
  }, [convex, router]);

  /**
   * Nobody asked: installs only if the app confirms the person is still
   * away. Never asks anything and never drops a send.
   */
  const installAway = useCallback(async () => {
    if (pendingSendCount(convex) > 0) {
      return;
    }
    saveResumePoint(router.state.location.href);
    if (!(await installWhileAway())) {
      // The person came back first: nothing to reopen later.
      takeResumePoint();
    }
  }, [convex, router]);

  useEffect(() => {
    if (!state.requested) {
      return;
    }
    const plan = restartPlan(working);
    if (plan === "wait" && !workingFailed) {
      // Still loading who's working: decide once it's known (this re-runs),
      // saying so meanwhile; still unknown after a moment, ask instead.
      setRestartState({ notice: restartNotice({ kind: "checking" }) });
      const timer = setTimeout(
        () => setRestartState({ asking: true, notice: null, requested: false }),
        WORKING_COUNT_WAIT_MS
      );
      return () => clearTimeout(timer);
    }
    setRestartState({ notice: null, requested: false });
    if (plan === "now") {
      restart();
    } else {
      // Agents working, or the count couldn't be read: ask.
      setRestartState({ asking: true });
    }
  }, [state.requested, working, workingFailed, restart]);

  /**
   * "Update when they finish", agents done: installs at the first moment
   * the person isn't using the computer and nothing fullscreen is in front
   * (the app checks again). Never asks anything, never drops a send.
   */
  const installQuiet = useCallback(async () => {
    if (restartState.restarting || pendingSendCount(convex) > 0) {
      return;
    }
    const due = shouldFinishWaitingUpdate({
      needsPermission,
      presence: await readPresence(),
      ready,
      waiting: restartState.waiting,
      workingAgents: working,
    });
    if (!due) {
      return;
    }
    saveResumePoint(router.state.location.href);
    if (!(await installWhenQuiet())) {
      takeResumePoint();
    }
  }, [convex, router, needsPermission, ready, working]);

  useEffect(() => {
    if (!(state.waiting && ready && working === 0)) {
      return;
    }
    installQuiet();
    const timer = setInterval(installQuiet, QUIET_CHECK_MS);
    return () => clearInterval(timer);
  }, [state.waiting, ready, working, installQuiet]);

  useEffect(() => {
    if (!(ready && autoInstall) || needsPermission) {
      return;
    }
    const timer = setInterval(async () => {
      if (restartState.restarting) {
        return;
      }
      const due = shouldAutoInstall({
        enabled: autoInstall,
        needsPermission,
        pendingSends: pendingSendCount(convex),
        presence: await readPresence(),
        ready,
        workingAgents: working,
      });
      if (due) {
        await installAway();
      }
    }, AWAY_CHECK_MS);
    return () => clearInterval(timer);
  }, [ready, autoInstall, needsPermission, working, convex, installAway]);

  return { restart, state, working };
};

/**
 * Once per launch: reopens the screen an update restart left, and says the
 * app was updated.
 */
const useAfterUpdate = (currentVersion: string | undefined) => {
  const router = useRouter();
  useEffect(() => {
    const path = takeResumePoint();
    if (path && path !== router.state.location.href) {
      router.history.push(path);
    }
  }, [router]);
  useEffect(() => {
    if (!currentVersion) {
      return;
    }
    if (noteVersionSeen(currentVersion)) {
      toast.success(`Handoff updated to v${currentVersion}`);
    }
  }, [currentVersion]);
};

interface RestartDialogProps {
  /** Agents working; `undefined`: the count couldn't be read. */
  count: number | undefined;
  onOpenChange: (open: boolean) => void;
  onRestartNow: () => void;
  onWait: () => void;
  open: boolean;
}

/** What the dialog says: working agents, or a count that couldn't be read. */
const restartQuestion = (
  count: number | undefined
): { description: string; title: string } => {
  if (count === undefined) {
    return {
      title: "Couldn't check your agents",
      description:
        "If an agent is working, restarting now stops it mid-step. Handoff can update by itself once your agents are done.",
    };
  }
  const one = count === 1;
  return {
    title: workingLabel(count),
    description: `Restarting now stops ${one ? "it" : "them"} mid-step. Handoff can update by itself as soon as ${one ? "it's" : "they're"} done.`,
  };
};

/** "2 agents are working": update when they finish, or restart anyway. */
const RestartDialog = ({
  count,
  onOpenChange,
  onRestartNow,
  onWait,
  open,
}: RestartDialogProps) => {
  const { description, title } = restartQuestion(count);
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent className="sm:max-w-[420px]">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button onClick={onRestartNow} variant="outline">
            Restart now
          </Button>
          <Button autoFocus onClick={onWait}>
            Update when they finish
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/**
 * Above the user row: the download line, then the "Update ready" card.
 * Also runs the restart rules (it is always mounted in the desktop app).
 */
export const AppUpdateFooter = () => {
  const reply = useAppUpdate();
  const update = sidebarUpdate(reply);
  const ready = update.kind === "ready";
  const needsPermission = update.kind === "ready" && update.needsPermission;
  const { restart, state, working } = useUpdateController(
    ready,
    needsPermission
  );
  useAfterUpdate(reply?.currentVersion);

  const onOpenChange = useCallback((open: boolean) => {
    if (!open) {
      setRestartState({ asking: false });
    }
  }, []);
  const onWait = useCallback(
    () => setRestartState({ asking: false, waiting: true }),
    []
  );
  const onRestartNow = useCallback(() => restart(), [restart]);
  const onCancelWait = useCallback(
    () => setRestartState({ waiting: false }),
    []
  );

  if (update.kind === "downloading") {
    return (
      <UpdateProgressLine percent={update.percent} version={update.version} />
    );
  }
  if (update.kind !== "ready") {
    return null;
  }
  return (
    <>
      <UpdateCard
        needsPermission={update.needsPermission}
        note={update.note}
        notice={state.notice}
        onCancelWait={onCancelWait}
        onRestart={requestUpdateRestart}
        restarting={state.restarting}
        version={update.version}
        waitingFor={state.waiting ? working : null}
      />
      <RestartDialog
        count={working}
        onOpenChange={onOpenChange}
        onRestartNow={onRestartNow}
        onWait={onWait}
        open={state.asking}
      />
    </>
  );
};

/** "v0.1.52" next to the gear; opens the status, Check now and What's new. */
export const AppVersionButton = () => {
  const reply = useAppUpdate();
  const [open, setOpen] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!open) {
      return;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), PANEL_TICK_MS);
    return () => clearInterval(timer);
  }, [open]);

  const onOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) {
      setShowNotes(false);
    }
  }, []);
  const onToggleNotes = useCallback(() => setShowNotes((shown) => !shown), []);
  const status = useMemo(
    () => (reply ? statusLine(reply, now) : null),
    [reply, now]
  );

  if (!(reply?.currentVersion && status)) {
    return null;
  }
  const notes = whatsNew(reply);
  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label={`Handoff v${reply.currentVersion}: updates`}
          className="text-fg-4 hover:text-fg-2 hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent data-[state=open]:text-fg-2 text-2xs h-6.5 shrink-0 rounded-md px-1.5 font-mono tabular-nums transition-colors group-data-[collapsible=icon]:hidden"
          type="button"
        >
          v{reply.currentVersion}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[272px]" side="top">
        <VersionPanel
          bullets={notes.bullets}
          checking={
            reply.status.state === "checking" ||
            reply.status.state === "downloading"
          }
          currentVersion={reply.currentVersion}
          notesVersion={notes.version}
          onCheck={checkForUpdates}
          onToggleNotes={onToggleNotes}
          showNotes={showNotes}
          status={status}
        />
      </PopoverContent>
    </Popover>
  );
};
