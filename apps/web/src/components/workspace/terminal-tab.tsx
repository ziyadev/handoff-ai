import { CopyIcon, EraserIcon } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "#/components/ui/button.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import {
  MobileKeyRow,
  toControl,
} from "#/components/workspace/terminal/mobile-keys.tsx";
import {
  ShellStatusBar,
  shellStatus,
} from "#/components/workspace/terminal/shell-status.tsx";
import type { ShellLabels } from "#/components/workspace/terminal/shell-strip.tsx";
import { ShellStrip } from "#/components/workspace/terminal/shell-strip.tsx";
import type { ShellEntry } from "#/components/workspace/terminal/terminal-store.ts";
import {
  clearShell,
  closeShell,
  openViewerShell,
  setActiveShell,
  setAgentPaused,
  syncTeammateShell,
  useSessionTerminals,
} from "#/components/workspace/terminal/terminal-store.ts";
import type { TerminalViewHandle } from "#/components/workspace/terminal/xterm-view.tsx";
import { XtermView } from "#/components/workspace/terminal/xterm-view.tsx";
import type { TerminalTabProps } from "#/components/workspace/types.ts";
import { WorkspaceToolbar } from "#/components/workspace/workspace-toolbar.tsx";
import { useMediaQuery } from "#/hooks/use-media-query.ts";
import { isViewerDriving } from "#/lib/session-store.ts";
import { useViewer } from "#/lib/viewer.ts";

// Terminal tab: xterm.js shells behind `TerminalTransport` (terminal/). The
// agent's shell is always there and read-only; the viewer opens their own
// shells only while driving; a teammate who drives shows up read-only.
// Shells live in terminal/terminal-store.ts, so they keep running and keep
// their scrollback while this tab is unmounted.

const PHONE_QUERY = "(max-width: 639px), (pointer: coarse)";
const WHITESPACE = /\s+/u;

const firstName = (name: string) => name.trim().split(WHITESPACE)[0] ?? name;

const ToolbarAction = ({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof CopyIcon;
  label: string;
  onClick: () => void;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        onClick={onClick}
        size="icon-sm"
        variant="ghost"
      >
        <Icon />
      </Button>
    </TooltipTrigger>
    <TooltipContent side="bottom">{label}</TooltipContent>
  </Tooltip>
);

export const TerminalTab = ({
  data,
  driving,
  onTakeOver,
  runtime,
  session,
}: TerminalTabProps) => {
  const viewer = useViewer();
  const phone = useMediaQuery(PHONE_QUERY);
  const sessionId = session.id;
  const { driver, state } = runtime;
  const agentDriving = driver.kind === "agent";
  const ended = state === "finished" || state === "failed";
  // Streams only when the agent is mid-run as the tab first opens; otherwise
  // its commands already ran and print at once.
  const terminals = useSessionTerminals(
    sessionId,
    data,
    agentDriving && state === "running"
  );
  const [view, setView] = useState<TerminalViewHandle | null>(null);
  const [ctrlArmed, setCtrlArmed] = useState(false);

  const teammate =
    driver.kind === "human" && !isViewerDriving(driver)
      ? { name: firstName(driver.name), color: driver.color }
      : undefined;
  const teammateName = teammate?.name;
  const teammateColor = teammate?.color;
  const driverFirstName = driving ? viewer.firstName : teammateName;

  useEffect(() => {
    setAgentPaused(sessionId, !(agentDriving && state === "running"));
  }, [agentDriving, sessionId, state]);

  useEffect(() => {
    syncTeammateShell(
      sessionId,
      data,
      teammateName && teammateColor
        ? { name: teammateName, color: teammateColor }
        : undefined
    );
  }, [data, sessionId, teammateColor, teammateName]);

  const labels = useMemo<ShellLabels>(
    () => ({
      harness: session.harness,
      labelFor: (shell: ShellEntry) => {
        if (shell.kind === "agent") {
          return session.agent;
        }
        if (shell.kind === "teammate") {
          return `${shell.ownerName ?? "Teammate"}'s shell`;
        }
        const suffix = shell.ordinal > 1 ? ` ${shell.ordinal}` : "";
        return `${viewer.firstName}'s shell${suffix}`;
      },
    }),
    [session.agent, session.harness, viewer.firstName]
  );

  const active = terminals.shells.find(
    (shell) => shell.id === terminals.activeId
  );
  const interactive = active?.kind === "viewer" && driving;

  const onOpen = useCallback(
    () => openViewerShell(sessionId, data),
    [data, sessionId]
  );
  // Back to the viewer's existing shell if they had one, else a new one.
  const ownShellId = terminals.shells.find(
    (shell) => shell.kind === "viewer"
  )?.id;
  const onTakeOverToShell = useCallback(() => {
    onTakeOver();
    if (ownShellId) {
      setActiveShell(sessionId, ownShellId);
    } else {
      openViewerShell(sessionId, data);
    }
  }, [data, onTakeOver, ownShellId, sessionId]);
  const onClose = useCallback(
    (shellId: string) => closeShell(sessionId, shellId),
    [sessionId]
  );
  const onValueChange = useCallback(
    (shellId: string) => setActiveShell(sessionId, shellId),
    [sessionId]
  );

  const onCopy = useCallback(async () => {
    const text = view?.text() ?? "";
    if (!text) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied terminal output");
    } catch {
      toast.error("Couldn't copy. Select the text and press Ctrl+C.");
    }
  }, [view]);
  const onClear = useCallback(() => {
    if (active) {
      clearShell(active.id, interactive);
      view?.focus();
    }
  }, [active, interactive, view]);

  const onKey = useCallback(
    (sequence: string) => {
      view?.input(sequence);
    },
    [view]
  );
  const onToggleCtrl = useCallback(() => setCtrlArmed((armed) => !armed), []);
  const mapInput = useCallback(
    (input: string) => {
      if (!ctrlArmed) {
        return input;
      }
      setCtrlArmed(false);
      return toControl(input) ?? input;
    },
    [ctrlArmed]
  );

  if (!active) {
    // Server render and the first client pass: an empty well, no layout jump.
    return <div className="bg-sunken h-full" />;
  }

  const status = shellStatus({
    agent: session.agent,
    driverFirstName,
    driving,
    ended,
    hasScript: data.terminal.steps.length > 0,
    shell: active,
    shellLabel: labels.labelFor(active),
    teammateFirstName: teammateName,
  });
  const offerTakeOver =
    active.kind === "viewer" && !driving && !ended ? onTakeOver : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <WorkspaceToolbar>
        {/* Phones keep the row for the tabs; Ctrl+L still clears. */}
        <div className="flex items-center gap-1 max-sm:hidden">
          <ToolbarAction
            icon={CopyIcon}
            label="Copy output (or the selection)"
            onClick={onCopy}
          />
          <ToolbarAction icon={EraserIcon} label="Clear" onClick={onClear} />
        </div>
      </WorkspaceToolbar>
      <TabsPrimitive.Root
        activationMode="manual"
        className="flex min-h-0 flex-1 flex-col"
        onValueChange={onValueChange}
        value={terminals.activeId}
      >
        <ShellStrip
          activeId={terminals.activeId}
          canOpen={!ended}
          driving={driving}
          labels={labels}
          onClose={onClose}
          onOpen={onOpen}
          onTakeOver={onTakeOverToShell}
          shells={terminals.shells}
        />
        {terminals.shells.map((shell) => (
          <TabsPrimitive.Content
            className="flex min-h-0 flex-1 flex-col outline-none"
            key={shell.id}
            value={shell.id}
          >
            <XtermView
              interactive={shell.kind === "viewer" && driving}
              label={labels.labelFor(shell)}
              mapInput={mapInput}
              ref={setView}
              shellId={shell.id}
            />
          </TabsPrimitive.Content>
        ))}
      </TabsPrimitive.Root>
      {interactive && phone ? (
        <MobileKeyRow
          ctrl={ctrlArmed}
          onKey={onKey}
          onToggleCtrl={onToggleCtrl}
        />
      ) : null}
      <ShellStatusBar
        interactive={interactive}
        onTakeOver={offerTakeOver}
        status={status}
      />
    </div>
  );
};
