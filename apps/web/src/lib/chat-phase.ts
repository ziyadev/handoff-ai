// The Home chat's layout, as a small state machine. Pure.
//
//   empty ──send──▶ docking ──docked──▶ conversation
//   (with reduced motion, send goes straight to conversation)
//   failed / reset ──▶ empty;  open ──▶ conversation
//
// `empty`: greeting and the composer in the middle. `docking`: the composer
// glides from the middle to the bottom while the greeting floats away and
// the mark flies into the reply. `conversation`: messages above a composer
// docked at the bottom.

export type ChatPhase = "empty" | "docking" | "conversation";

export type ChatPhaseEvent =
  /** The first message is sent from the empty screen. */
  | { reducedMotion: boolean; type: "send" }
  /** The glide finished (or was cut short). */
  | { type: "docked" }
  /** A conversation opened directly (a link, the list). */
  | { type: "open" }
  /** "New chat": back to the greeting. */
  | { type: "reset" }
  /** The first send failed: the greeting comes back with the text. */
  | { type: "failed" };

/** Duration of the glide, in ms. */
export const DOCK_MS = 380;
/** Ease-out with a long tail: fast off the mark, settling softly. */
export const DOCK_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

export const initialChatPhase = (hasChat: boolean): ChatPhase =>
  hasChat ? "conversation" : "empty";

export const chatPhaseReducer = (
  phase: ChatPhase,
  event: ChatPhaseEvent
): ChatPhase => {
  switch (event.type) {
    case "send":
      if (phase !== "empty") {
        return phase;
      }
      return event.reducedMotion ? "conversation" : "docking";
    case "docked":
      return phase === "docking" ? "conversation" : phase;
    case "open":
      return "conversation";
    case "reset":
    case "failed":
      return "empty";
    default:
      return phase;
  }
};

/** Whether the composer sits at the bottom (messages above it). */
export const isDocked = (phase: ChatPhase): boolean => phase !== "empty";

/** The pixels the composer must start from so it seems not to have moved. */
export const dockOffset = (fromTop: number, toTop: number): number =>
  Math.round(fromTop - toTop);
