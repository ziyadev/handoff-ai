import { useCallback, useEffect, useRef, useState } from "react";
import type { SaveStatus } from "#/lib/autosave.ts";
import {
  createSerialQueue,
  SAVED_VISIBLE_MS,
  saveWithConflictRetry,
} from "#/lib/autosave.ts";
import {
  isConflict,
  toastTeamError,
  useUpdateAgentRole,
  useUpdateOrchestrator,
} from "#/lib/team.ts";
import type {
  AgentRolePatch,
  AgentRoleView,
  OrchestratorPatch,
  OrchestratorView,
} from "#/lib/team-types.ts";

// Saving in place (lib/autosave.ts): every editable field of the peek and the
// profiles sends just its own field, on the latest revision the page has. A
// conflict (someone saved first) re-sends that one field on the newer copy;
// a second conflict or any other failure toasts and rejects, so the field
// can go back to what is saved.

/** "Saving…" then "Saved" for a moment, for one field or one card. */
export const useSaveStatus = () => {
  const [status, setStatus] = useState<SaveStatus>("idle");
  useEffect(() => {
    if (status !== "saved") {
      return;
    }
    const timer = setTimeout(() => setStatus("idle"), SAVED_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [status]);
  return [status, setStatus] as const;
};

/** Wraps a save so the status follows it. */
export const useTrackedSave = <A extends unknown[]>(
  save: (...args: A) => Promise<void>
) => {
  const [status, setStatus] = useSaveStatus();
  const run = useCallback(
    async (...args: A) => {
      setStatus("saving");
      try {
        await save(...args);
        setStatus("saved");
      } catch (error) {
        setStatus("error");
        throw error;
      }
    },
    [save, setStatus]
  );
  return { status, save: run };
};

/** `(patch) => Promise<void>` for one agent role. */
export const useSaveRole = (role: AgentRoleView) => {
  const update = useUpdateAgentRole();
  const latest = useRef(role);
  latest.current = role;
  const [enqueue] = useState(createSerialQueue);
  return useCallback(
    (patch: AgentRolePatch) =>
      enqueue(async () => {
        try {
          await saveWithConflictRetry({
            attempt: () =>
              update({
                id: latest.current._id,
                expectedRevision: latest.current.revision,
                patch,
              }),
            isConflict,
          });
        } catch (error) {
          toastTeamError(
            error,
            `Couldn't save ${latest.current.name}. Try again.`
          );
          throw error;
        }
      }),
    [enqueue, update]
  );
};

/** `(patch) => Promise<void>` for one team (orchestrator). */
export const useSaveTeam = (team: OrchestratorView) => {
  const update = useUpdateOrchestrator();
  const latest = useRef(team);
  latest.current = team;
  const [enqueue] = useState(createSerialQueue);
  return useCallback(
    (patch: OrchestratorPatch) =>
      enqueue(async () => {
        try {
          await saveWithConflictRetry({
            attempt: () =>
              update({
                id: latest.current._id,
                expectedRevision: latest.current.revision,
                patch,
              }),
            isConflict,
          });
        } catch (error) {
          toastTeamError(
            error,
            `Couldn't save ${latest.current.name}. Try again.`
          );
          throw error;
        }
      }),
    [enqueue, update]
  );
};
