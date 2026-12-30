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

// ---- Your own browser, through Handoff's extension (docs/browser.md) ----

export type BrowserName = "Brave" | "Chrome" | "Edge";
export type ExtensionCheck = FunctionReturnType<
  typeof api.browser.checkExtension
>;

/** How long Connect waits for the extension before checking anyway. */
const CONNECT_WAIT_MS = 15_000;
const CONNECT_POLL_MS = 750;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Install, Connect, Check and Disconnect for the person's own browser.
 * Connect waits for the extension to connect, then runs the check.
 */
export const useExtensionActions = () => {
  const client = useQueryClient();
  const statusAction = useAction(api.browser.status);
  const installAction = useAction(api.browser.installExtension);
  const connectAction = useAction(api.browser.connectExtension);
  const checkAction = useAction(api.browser.checkExtension);
  const disconnectAction = useAction(api.browser.disconnectExtension);
  const [pending, setPending] = useState<
    "check" | "connect" | "disconnect" | "install" | undefined
  >();
  const [check, setCheck] = useState<ExtensionCheck | undefined>();
  const [folder, setFolder] = useState<string | undefined>();

  const runCheck = useCallback(async () => {
    const result = await checkAction({});
    setCheck(result);
    client.setQueryData(STATUS_KEY, await statusAction({}));
    return result;
  }, [checkAction, client, statusAction]);

  const guarded = useCallback(
    async (
      kind: "check" | "connect" | "disconnect" | "install",
      work: () => Promise<void>
    ) => {
      setPending(kind);
      try {
        await work();
      } catch (error) {
        toast.error(errorMessage(error, "Handoff didn't respond."));
      } finally {
        setPending(undefined);
      }
    },
    []
  );

  const install = useCallback(
    (browser: BrowserName) =>
      guarded("install", async () => {
        const result = await installAction({ browser });
        setFolder(result.folder);
        if (result.error) {
          toast.error(result.error);
        }
      }),
    [guarded, installAction]
  );

  const connect = useCallback(
    (browser: BrowserName) =>
      guarded("connect", async () => {
        setCheck(undefined);
        const result = await connectAction({ browser });
        if (result.error) {
          toast.error(result.error);
          return;
        }
        const deadline = Date.now() + CONNECT_WAIT_MS;
        while (Date.now() < deadline) {
          // biome-ignore lint/performance/noAwaitInLoops: waiting for the extension
          const now = await statusAction({});
          client.setQueryData(STATUS_KEY, now);
          if (now.extension.connected) {
            break;
          }
          await sleep(CONNECT_POLL_MS);
        }
        await runCheck();
      }),
    [client, connectAction, guarded, runCheck, statusAction]
  );

  const recheck = useCallback(
    () =>
      guarded("check", async () => {
        await runCheck();
      }),
    [guarded, runCheck]
  );

  const disconnect = useCallback(
    () =>
      guarded("disconnect", async () => {
        setCheck(undefined);
        client.setQueryData(STATUS_KEY, await disconnectAction({}));
      }),
    [client, disconnectAction, guarded]
  );

  return { check, connect, disconnect, folder, install, pending, recheck };
};
