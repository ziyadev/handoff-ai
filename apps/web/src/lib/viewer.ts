// The signed-in person as they appear in the mock pages. Mock data keys them
// as `YOU_ID` ("you") and mentions them as `@you`; these helpers swap in the
// real user's name, avatar and handle at render time.

import { useMemo } from "react";
import type { DisplayUser } from "#/lib/auth-user.ts";
import { useCurrentUser } from "#/lib/auth-user.ts";
import { participantById } from "#/lib/mock-threads.ts";
import type { HumanParticipant, Participant } from "#/lib/thread-types.ts";
import { YOU_ID } from "#/lib/thread-types.ts";

export interface Viewer {
  firstName: string;
  /** Mention handle: the lowercased first name ("Dana Lee" -> "dana"). */
  handle: string;
  image: string | null;
  name: string;
}

const WHITESPACE = /\s+/u;
const NON_HANDLE_CHARS = /[^\w-]/gu;
const VIEWER_MENTION = /@you\b/gu;
const FALLBACK_HANDLE = "me";

export const toViewer = (user: DisplayUser): Viewer => {
  const firstName = user.name.trim().split(WHITESPACE)[0] || user.name;
  const handle =
    firstName.toLowerCase().replace(NON_HANDLE_CHARS, "") || FALLBACK_HANDLE;
  return { name: user.name, firstName, handle, image: user.image };
};

/** The signed-in user, shaped for mock participants. `_app` routes only. */
export const useViewer = (): Viewer => {
  const { name, email, image } = useCurrentUser();
  return useMemo(() => toViewer({ name, email, image }), [name, email, image]);
};

export const isViewerId = (id: string | undefined): boolean => id === YOU_ID;

/** Swaps the mock viewer's placeholder name, handle and avatar for the real ones. */
export const withViewerHuman = (
  human: HumanParticipant,
  viewer: Viewer
): HumanParticipant =>
  isViewerId(human.id)
    ? {
        ...human,
        name: viewer.name,
        handle: viewer.handle,
        image: viewer.image,
      }
    : human;

/** `withViewerHuman` for any participant; agents pass through. */
export const withViewer = (
  participant: Participant,
  viewer: Viewer
): Participant =>
  participant.kind === "human"
    ? withViewerHuman(participant, viewer)
    : participant;

/** Display name for a mock person id (`YOU_ID` becomes the real name). */
export const nameFor = (id: string, name: string, viewer: Viewer): string =>
  isViewerId(id) ? viewer.name : name;

/** Rewrites mock `@you` mentions to the viewer's real handle. */
export const withViewerMentions = (text: string, viewer: Viewer): string =>
  text.replace(VIEWER_MENTION, `@${viewer.handle}`);

/** A mock-roster participant (lib/mock-threads.ts), with the viewer resolved. */
export const useParticipant = (id: string): Participant | undefined => {
  const viewer = useViewer();
  const participant = participantById(id);
  return participant && withViewer(participant, viewer);
};
