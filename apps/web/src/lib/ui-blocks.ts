import { SHELL_NAMES } from "@handoff/backend/convex/computerCommandModel";
import type {
  BlockAction,
  BlockButton,
} from "@handoff/backend/convex/uiBlockModel";
import { actionSummary } from "@handoff/backend/convex/uiBlockModel";

/**
 * UI blocks under agent messages (@handoff/backend uiBlockModel.ts): what
 * the web app needs to decide about a button before it runs. The server set
 * `confirm` when the agent's "Ask me first" list covers an action. A
 * "do this on my computer" button asks through its own flow: the server
 * answers whether this click needs a yes (the first time, and every time
 * for a destructive command), and a destructive one asks before the first
 * call too.
 */

export interface ConfirmCopy {
  /** The dialog's action button: says exactly what it does. */
  action: string;
  /** What happens, in plain words. */
  description: string;
  /** Red button and wording: it can't easily be undone. */
  destructive: boolean;
  /** The command behind a "do this on my computer" button (Details). */
  details?: { command: string; shell: string };
  title: string;
}

type RunOnComputer = Extract<BlockAction, { kind: "run_on_computer" }>;

const TRAILING_STOP = /[.!?\s]+$/u;

/** The dialog for a "do this on my computer" button. */
export const computerConfirmCopy = (
  action: RunOnComputer,
  destructive: string | undefined
): ConfirmCopy => {
  const says = action.says.replace(TRAILING_STOP, "");
  return {
    title: `${says}?`,
    description: destructive
      ? `Handoff will do this on your computer now. ${destructive} You'll be asked every time.`
      : "Handoff will do this on your computer. You're asked once; after that this button just runs.",
    action: destructive ? "Yes, do it" : "Allow",
    destructive: destructive !== undefined,
    details: {
      command: action.command,
      shell: SHELL_NAMES[action.shell],
    },
  };
};

/**
 * The confirm dialog to show before the first call, or null when the click
 * goes straight on (a "do this on my computer" button may still ask after).
 */
export const confirmCopy = (button: BlockButton): ConfirmCopy | null => {
  const { action } = button;
  if (action.kind === "run_on_computer") {
    return action.destructive
      ? computerConfirmCopy(action, action.destructive)
      : null;
  }
  if (button.confirm === undefined) {
    return null;
  }
  return {
    title: `${button.label}?`,
    action: button.label,
    description: button.confirm,
    destructive: false,
  };
};

/** A tooltip for a button: what it does, before it is clicked. */
export const buttonHint = (action: BlockAction): string =>
  actionSummary(action);

/** What a "do this on my computer" button reports after it ran. */
export interface ComputerRun {
  exitCode: number | null;
  ok: boolean;
  output: string;
  timedOut: boolean;
}

/** The result line, in plain words. */
export const computerRunHeadline = (
  run: ComputerRun,
  timeoutSeconds: number
): string => {
  if (run.timedOut) {
    return `Stopped: it was still running after ${timeoutSeconds} seconds.`;
  }
  return run.ok ? "Done." : "It didn't work.";
};

const HOST = /^https?:\/\/(?:www\.)?(?<host>[^/:?#]+)/iu;

/** A link card's site ("netlify.com"). */
export const hostOf = (url: string): string =>
  HOST.exec(url)?.groups?.host ?? url;
