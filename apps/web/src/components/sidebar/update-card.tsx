import {
  ArrowUp02Icon,
  RefreshIcon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { UpdateTone } from "#/lib/desktop-updates.ts";

// What the desktop sidebar shows about app updates (DESIGN.md 8.3, desktop
// footer): the "Update ready" card, the thin download line and the version
// panel. Plain props only; app-update.tsx wires them to the app.

interface UpdateCardProps {
  /**
   * Installing asks for an administrator's permission: it never installs
   * on its own, so the card says when it will.
   */
  needsPermission?: boolean;
  /** One line of what's new (the release's first bullet). */
  note: string | null;
  /**
   * Why Restart to update hasn't restarted yet, or couldn't ("Checking
   * whether an agent is working…", "Couldn't restart: …"). A press never
   * does nothing without a word.
   */
  notice?: string | null;
  onCancelWait: () => void;
  onRestart: () => void;
  restarting: boolean;
  version: string;
  /**
   * "Update when they finish": this many agents still working (0: they
   * are done, waiting for a moment nobody uses the computer; `undefined`:
   * not known yet). `null`: not waiting.
   */
  waitingFor: number | null | undefined;
}

/** "Updates when 2 agents finish", then "Updates when you step away". */
const waitingLabel = (count: number | undefined) => {
  if (count === undefined) {
    return "Updates when your agents finish";
  }
  if (count === 0) {
    return "Updates when you step away";
  }
  return count === 1
    ? "Updates when the agent finishes"
    : `Updates when ${count} agents finish`;
};

/** "Update ready · v0.1.53", what's new in one line, Restart to update. */
export const UpdateCard = ({
  needsPermission = false,
  note,
  notice = null,
  onCancelWait,
  onRestart,
  restarting,
  version,
  waitingFor,
}: UpdateCardProps) => {
  const waiting = waitingFor !== null;
  return (
    <section
      aria-label="Update ready"
      className="bg-card mb-1 rounded-xl border px-3 pt-2.5 pb-3 group-data-[collapsible=icon]:hidden"
      data-slot="update-card"
    >
      <div className="flex items-center gap-1.5 text-sm">
        <Icon className="text-brand size-3.5 shrink-0" icon={ArrowUp02Icon} />
        <span className="font-medium">Update ready</span>
        <span className="text-fg-3 tabular-nums">· v{version}</span>
      </div>
      {note ? (
        <p className="text-fg-2 mt-1 line-clamp-2 text-xs leading-snug">
          {note}
        </p>
      ) : null}
      {needsPermission ? (
        <p className="text-fg-3 mt-1 text-xs leading-snug">
          Needs your permission to install, so it waits until you next open
          Handoff.
        </p>
      ) : null}
      {waiting ? (
        <div className="mt-2.5 flex items-center gap-2">
          <p className="text-fg-2 min-w-0 flex-1 text-xs" role="status">
            {waitingLabel(waitingFor)}
          </p>
          <Button onClick={onCancelWait} size="xs" variant="ghost">
            Cancel
          </Button>
        </div>
      ) : (
        <Button
          className="mt-2.5 w-full"
          disabled={restarting}
          onClick={onRestart}
          size="sm"
        >
          {restarting ? "Restarting…" : "Restart to update"}
        </Button>
      )}
      {notice ? (
        <p
          className="text-fg-2 mt-1.5 text-xs leading-snug"
          data-slot="update-notice"
          role="status"
        >
          {notice}
        </p>
      ) : null}
    </section>
  );
};

/** While an update downloads: a thin line, nothing else. */
export const UpdateProgressLine = ({
  percent,
  version,
}: {
  percent: number | null;
  version: string;
}) => {
  const label = `Downloading Handoff v${version}`;
  return (
    <div
      aria-label={label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent ?? undefined}
      className="bg-sidebar-border mx-2 mb-1.5 h-0.5 overflow-hidden rounded-full group-data-[collapsible=icon]:hidden"
      data-slot="update-progress"
      role="progressbar"
      title={percent === null ? label : `${label} · ${percent}%`}
    >
      <div
        className={cn(
          "bg-brand h-full origin-left rounded-full transition-transform duration-300",
          percent === null && "animate-pulse"
        )}
        style={{ transform: `scaleX(${(percent ?? 30) / 100})` }}
      />
    </div>
  );
};

const toneDot: Record<UpdateTone, string> = {
  neutral: "bg-fg-4",
  success: "bg-green",
  attention: "bg-brand",
  error: "bg-red",
};

interface VersionPanelProps {
  bullets: string[];
  checking: boolean;
  currentVersion: string;
  notesVersion: string;
  onCheck: () => void;
  onToggleNotes: () => void;
  showNotes: boolean;
  status: { text: string; tone: UpdateTone };
}

/** The version's popover: status, Check now, What's new. */
export const VersionPanel = ({
  bullets,
  checking,
  currentVersion,
  notesVersion,
  onCheck,
  onToggleNotes,
  showNotes,
  status,
}: VersionPanelProps) => (
  <div className="flex flex-col" data-slot="version-panel">
    <div className="px-2 pt-1.5 pb-2">
      <p className="text-sm font-medium">Handoff v{currentVersion}</p>
      <p
        className="text-fg-2 mt-0.5 flex items-center gap-1.5 text-xs"
        role="status"
      >
        <span
          className={cn("size-1.5 shrink-0 rounded-full", toneDot[status.tone])}
        />
        {status.text}
      </p>
    </div>
    {showNotes ? (
      <div className="border-divider border-t px-2 pt-2 pb-2.5">
        <p className="text-fg-3 text-2xs font-semibold tracking-[0.06em] uppercase">
          What's new in v{notesVersion}
        </p>
        {bullets.length > 0 ? (
          <ul className="text-fg-2 mt-1.5 flex list-disc flex-col gap-1 pl-4 text-sm leading-snug">
            {bullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-3 mt-1.5 text-sm">No notes for this version.</p>
        )}
      </div>
    ) : null}
    <div className="border-divider flex gap-1 border-t px-1 pt-1">
      <Button disabled={checking} onClick={onCheck} size="sm" variant="ghost">
        <Icon className={cn(checking && "animate-spin")} icon={RefreshIcon} />
        Check now
      </Button>
      <Button
        aria-expanded={showNotes}
        onClick={onToggleNotes}
        size="sm"
        variant="ghost"
      >
        <Icon icon={SparklesIcon} />
        What's new
      </Button>
    </div>
  </div>
);
