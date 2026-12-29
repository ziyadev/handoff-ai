import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { errorMessage } from "#/lib/repositories.ts";

// Apps on this computer (desktop app, docs/desktop.md): off for every agent
// until a person turns it on for that agent on its profile. The runtime
// enforces the rest (declared effects, Ask me first, Stop, waiting while the
// person uses the computer).

export type DesktopAppsStatus = FunctionReturnType<
  typeof api.desktopApps.status
>;

const STATUS_KEY = ["handoff-desktop-apps-status"] as const;
const STATUS_REFRESH_MS = 5000;

/** Whether agents can use apps here, kept fresh while shown. */
export const useDesktopAppsStatus = (enabled = true) => {
  const status = useAction(api.desktopApps.status);
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => status({}),
    enabled: IS_DESKTOP && enabled,
    refetchInterval: STATUS_REFRESH_MS,
    staleTime: STATUS_REFRESH_MS,
  });
};

type Pending = "resume" | "settings" | "stop" | undefined;

/** Stop / turn back on / open the computer's permission settings. */
export const useDesktopAppsActions = () => {
  const client = useQueryClient();
  const stopAction = useAction(api.desktopApps.stop);
  const resumeAction = useAction(api.desktopApps.resume);
  const settingsAction = useAction(api.desktopApps.openSettings);
  const [pending, setPending] = useState<Pending>();
  const run = useCallback(
    async (
      kind: Exclude<Pending, undefined>,
      call: () => Promise<DesktopAppsStatus>
    ) => {
      setPending(kind);
      try {
        client.setQueryData(STATUS_KEY, await call());
      } catch (error) {
        toast.error(errorMessage(error, "Handoff didn't respond."));
      } finally {
        setPending(undefined);
      }
    },
    [client]
  );
  const stop = useCallback(
    () => run("stop", () => stopAction({})),
    [run, stopAction]
  );
  const resume = useCallback(
    () => run("resume", () => resumeAction({})),
    [run, resumeAction]
  );
  const openSettings = useCallback(
    (pane: "accessibility" | "screen") =>
      run("settings", () => settingsAction({ pane })),
    [run, settingsAction]
  );
  return { openSettings, pending, resume, stop };
};

/** Turns one agent's use of apps on or off (a person only). */
export const useSetDesktopApps = () =>
  useMutation(api.agentRoles.setDesktopApps);
