import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { BrowserTabView } from "@handoff/backend/convex/browserTabsModel";
import { NOW_ON_MS, nowOnTab } from "@handoff/backend/convex/browserTabsModel";
import { ChromeIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useAction } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";

// The Browser's tabs in a chat, thread or task (docs/browser.md): the tabs
// its agents opened in its tab group of the person's Chrome, as the runtime
// reports them. A compact "Tabs · N" in the header; its list shows each
// tab's icon, title and address, which one an agent is on now, and the
// closed ones. A click on an open tab brings it to the front in Chrome.

/** How often "now on" is looked at again (it ends NOW_ON_MS after the last action). */
const TICK_MS = 10_000;

const useNow = (): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
};

/** An address without its scheme, for one short line. */
const shortUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.host}${path}${parsed.search}`;
  } catch {
    return url;
  }
};

/** The page's icon (a broken one shows nothing), else Chrome's. */
const Favicon = ({
  className,
  tab,
}: {
  className?: string;
  tab: BrowserTabView;
}) => {
  if (!tab.favIconUrl) {
    return (
      <Icon
        aria-hidden="true"
        className={cn("text-fg-3 size-3.5 shrink-0", className)}
        icon={ChromeIcon}
      />
    );
  }
  return (
    <img
      alt=""
      className={cn("size-3.5 shrink-0 rounded-[3px]", className)}
      height={14}
      referrerPolicy="no-referrer"
      src={tab.favIconUrl}
      width={14}
    />
  );
};

const TabRow = ({
  nowOn,
  onFocus,
  tab,
}: {
  nowOn: boolean;
  onFocus: (tab: BrowserTabView) => void;
  tab: BrowserTabView;
}) => {
  const closed = tab.state === "closed";
  const onClick = useCallback(() => onFocus(tab), [onFocus, tab]);
  let state: string | null = null;
  if (nowOn) {
    state = "Now on";
  } else if (closed) {
    state = "Closed";
  }
  return (
    <li>
      <button
        aria-label={`${tab.title || shortUrl(tab.url)}${state ? ` · ${state}` : ""}`}
        className={cn(
          "hover:bg-surface-2 focus-visible:ring-ring flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 disabled:hover:bg-transparent",
          closed && "opacity-60"
        )}
        data-tab-state={nowOn ? "now-on" : tab.state}
        disabled={closed}
        onClick={onClick}
        title={closed ? "This tab is closed" : "Show this tab in Chrome"}
        type="button"
      >
        <Favicon tab={tab} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={cn(
              "truncate text-sm",
              closed ? "text-fg-3 line-through" : "text-foreground"
            )}
          >
            {tab.title || shortUrl(tab.url) || "New tab"}
          </span>
          <span className="text-fg-3 truncate font-mono text-[11px]">
            {shortUrl(tab.url)}
          </span>
        </span>
        {state ? (
          <span
            className={cn(
              "rounded-pill flex shrink-0 items-center gap-1 px-1.5 text-[11px] font-medium",
              nowOn ? "text-brand bg-brand-soft" : "text-fg-3 bg-surface-2"
            )}
          >
            {nowOn ? (
              <span
                aria-hidden="true"
                className="bg-brand size-1.5 animate-pulse rounded-full"
              />
            ) : null}
            {state}
          </span>
        ) : null}
      </button>
    </li>
  );
};

/** Open tabs first (newest first), then the closed ones. */
const ordered = (tabs: readonly BrowserTabView[]): BrowserTabView[] => [
  ...tabs.filter((tab) => tab.state === "open"),
  ...tabs.filter((tab) => tab.state === "closed"),
];

/**
 * "Tabs · N" in a chat's or thread's header; nothing until its agents open
 * a tab (and nothing outside the desktop app).
 */
export const BrowserTabs = ({
  className,
  threadId,
}: {
  className?: string;
  threadId: Id<"threads"> | undefined;
}) => {
  const { data: tabs } = useQuery(
    convexQuery(
      api.browserTabs.forThread,
      IS_DESKTOP && threadId ? { threadId } : "skip"
    )
  );
  const focusTab = useAction(api.browserTabs.focusTab);
  const now = useNow();
  const onFocus = useCallback(
    (tab: BrowserTabView) => {
      focusTab({ id: tab.id })
        .then((result) => {
          if (!result.ok) {
            toast.error(result.message ?? "Couldn't show that tab.");
          }
        })
        .catch(() => toast.error("Couldn't show that tab."));
    },
    [focusTab]
  );
  if (!tabs || tabs.length === 0) {
    return null;
  }
  const open = tabs.filter((tab) => tab.state === "open").length;
  const current = nowOnTab(tabs, now);
  const label = `Tabs · ${open}`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          aria-label={
            current
              ? `${label}, an agent is on ${current.title || shortUrl(current.url)}`
              : label
          }
          className={cn(
            "text-fg-2 bg-surface-2/70 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring rounded-pill flex h-6 shrink-0 items-center gap-1 px-2 text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2",
            className
          )}
          data-testid="browser-tabs"
          title={`The Browser's tabs here: an agent's tab counts as current for ${Math.round(NOW_ON_MS / 60_000)} min after its last action`}
          type="button"
        >
          {current ? (
            <Favicon tab={current} />
          ) : (
            <Icon className="size-3.5" icon={ChromeIcon} />
          )}
          {label}
          {current ? (
            <span
              aria-hidden="true"
              className="bg-brand size-1.5 animate-pulse rounded-full"
            />
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-1.5">
        <p className="text-fg-3 px-2 pt-1 pb-1.5 text-xs font-medium">
          Tabs agents opened here, in Chrome
        </p>
        <ul className="flex max-h-80 flex-col overflow-y-auto">
          {ordered(tabs).map((tab) => (
            <TabRow
              key={tab.id}
              nowOn={current?.id === tab.id}
              onFocus={onFocus}
              tab={tab}
            />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
};
