import type {
  BlockAction,
  BlockButton,
} from "@handoff/backend/convex/uiBlockModel";
import {
  actionSummary,
  needsConfirm,
} from "@handoff/backend/convex/uiBlockModel";

/**
 * UI blocks under agent messages (@handoff/backend uiBlockModel.ts): what
 * the web app needs to decide about a button before it runs. The server set
 * `confirm` when the agent's "Ask me first" list covers the action; the
 * power actions always confirm here too, whatever the row says.
 */

export interface ConfirmCopy {
  /** The dialog's action button: says exactly what it does. */
  action: string;
  /** What happens, in plain words. */
  description: string;
  /** Red button and wording: the computer turns off, restarts or sleeps. */
  destructive: boolean;
  title: string;
}

const POWER_TITLES = {
  shutdown: { title: "Shut down this computer?", action: "Shut down now" },
  restart: { title: "Restart this computer?", action: "Restart now" },
  sleep: { title: "Put this computer to sleep?", action: "Sleep now" },
} as const;

/** The confirm dialog for a button, or null when a click is enough. */
export const confirmCopy = (button: BlockButton): ConfirmCopy | null => {
  if (!needsConfirm(button)) {
    return null;
  }
  const { action } = button;
  if (action.kind === "power") {
    const words = POWER_TITLES[action.action];
    return {
      title: words.title,
      action: words.action,
      description: actionSummary(action),
      destructive: action.action !== "sleep",
    };
  }
  return {
    title: `${button.label}?`,
    action: button.label,
    description: button.confirm ?? actionSummary(action),
    destructive: false,
  };
};

/** A tooltip for a button: what it does, before it is clicked. */
export const buttonHint = (action: BlockAction): string =>
  actionSummary(action);

const HOST = /^https?:\/\/(?:www\.)?(?<host>[^/:?#]+)/iu;

/** A link card's site ("netlify.com"). */
export const hostOf = (url: string): string =>
  HOST.exec(url)?.groups?.host ?? url;
