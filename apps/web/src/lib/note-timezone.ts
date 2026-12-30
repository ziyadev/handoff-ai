import { api } from "@handoff/backend/convex/_generated/api";
import { useMutation } from "convex/react";
import { useEffect } from "react";

/**
 * Tells the backend which timezone this app runs in, once per load: it is
 * kept on the person's profile when they never set one, so the clock times
 * they say to an agent ("every morning at 7") are theirs, not UTC
 * (memberProfiles.noteTimezone; a zone they typed is never replaced).
 */
export const useNoteTimezone = (workspaceId: string | undefined) => {
  const note = useMutation(api.memberProfiles.noteTimezone);
  useEffect(() => {
    if (!workspaceId) {
      return;
    }
    note({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(
      () => {
        // Best effort: the profile's timezone field still works by hand.
      }
    );
  }, [note, workspaceId]);
};
