import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { errorMessage } from "#/lib/repositories.ts";

// The web browser on this computer (desktop app, docs/browser.md):
// Settings > Connections > Web browser reads it through the local runtime.
// Every agent can browse; Handoff picks the browser itself.

export type BrowserStatus = FunctionReturnType<typeof api.browser.status>;

const STATUS_KEY = ["handoff-browser-status"] as const;
const STATUS_REFRESH_MS = 5000;

/** The browser's status, kept fresh while shown (the window can be closed). */
export const useBrowserStatus = (enabled = true) => {
  const status = useAction(api.browser.status);
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => status({}),
    enabled: IS_DESKTOP && enabled,
    refetchInterval: STATUS_REFRESH_MS,
    staleTime: STATUS_REFRESH_MS,
  });
};

/** Open / install, each updating the shown status. */
export const useBrowserActions = () => {
  const client = useQueryClient();
  const openAction = useAction(api.browser.open);
  const installAction = useAction(api.browser.install);
  const [pending, setPending] = useState<"install" | "open" | undefined>();
  const run = useCallback(
    async (kind: "install" | "open", call: () => Promise<BrowserStatus>) => {
      setPending(kind);
      try {
        const next = await call();
        client.setQueryData(STATUS_KEY, next);
        if (next.error) {
          toast.error(next.error);
        }
      } catch (error) {
        toast.error(errorMessage(error, "The browser didn't respond."));
      } finally {
        setPending(undefined);
      }
    },
    [client]
  );
  const open = useCallback(
    (url?: string) => run("open", () => openAction(url ? { url } : {})),
    [openAction, run]
  );
  const install = useCallback(
    () => run("install", () => installAction({})),
    [installAction, run]
  );
  return { install, open, pending };
};
