import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { errorMessage } from "#/lib/repositories.ts";

// The Handoff browser on this computer (desktop app, docs/browser.md):
// Settings > Connections > Web browser and the agent's "Can use the web
// browser" switch read and drive it through the local runtime.

export type BrowserStatus = FunctionReturnType<typeof api.browser.status>;
export type BrowserMode = BrowserStatus["mode"];

/** Which browser agents drive, as the setting offers it. */
export const BROWSER_MODE_OPTIONS: readonly {
  detail: string;
  label: string;
  value: BrowserMode;
}[] = [
  {
    value: "handoff",
    label: "Handoff browser (recommended)",
    detail:
      "A Chrome window just for your agents, with its own logins. Log into the sites they need once with Open Handoff browser.",
  },
  {
    value: "my-chrome",
    label: "My Chrome",
    detail:
      "Your everyday Chrome, with all your tabs and logins. In Chrome, open chrome://inspect/#remote-debugging and allow remote debugging (Chrome 144 or newer); Chrome asks you to allow each agent. Agents then see everything in that browser, so use it only with agents you trust.",
  },
  {
    value: "claude-chrome",
    label: "Claude in Chrome for Claude agents",
    detail:
      "Agents on Claude Code use the Claude in Chrome extension in your Chrome (needs the extension and a claude.ai login in Claude Code, not an API key). Other agents keep the Handoff browser.",
  },
];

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

/** Open / install / mode change, each updating the shown status. */
export const useBrowserActions = () => {
  const client = useQueryClient();
  const openAction = useAction(api.browser.open);
  const setModeAction = useAction(api.browser.setMode);
  const installAction = useAction(api.browser.install);
  const [pending, setPending] = useState<
    "install" | "mode" | "open" | undefined
  >();
  const run = useCallback(
    async (
      kind: "install" | "mode" | "open",
      call: () => Promise<BrowserStatus>
    ) => {
      setPending(kind);
      try {
        const next = await call();
        client.setQueryData(STATUS_KEY, next);
        if (next.error && kind !== "mode") {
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
  const setMode = useCallback(
    (mode: BrowserMode) => run("mode", () => setModeAction({ mode })),
    [run, setModeAction]
  );
  const install = useCallback(
    () => run("install", () => installAction({})),
    [installAction, run]
  );
  return { install, open, pending, setMode };
};
