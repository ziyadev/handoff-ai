import { Clock01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { PointerEvent, RefObject } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRecentThreads } from "#/components/sidebar/recent-context.tsx";
import { RecentRow } from "#/components/sidebar/recent-row.tsx";
import { useFlip } from "#/components/sidebar/use-flip.ts";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "#/components/ui/sidebar.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { RecentSections, RecentThread } from "#/lib/recent-threads.ts";
import { flattenSections } from "#/lib/recent-threads.ts";

const RECENT_LABEL = IS_DESKTOP ? "Recent tasks" : "Recent threads";

const SECTIONS = [
  { id: "needsYou", label: "Needs you" },
  { id: "pinned", label: "Pinned" },
  { id: "recent", label: "Recent" },
] as const satisfies readonly { id: keyof RecentSections; label: string }[];

/** Desktop: the tasks list stays short; Tasks (and ⌘K) has the rest. */
const DESKTOP_RECENT_MAX = 5;

/**
 * What the sidebar lists. Desktop app: every task that needs you and every
 * pinned one, then the latest others up to five rows in all, under one
 * "Recent tasks" label (a task that needs you shows its accent dot).
 */
export const sidebarSections = (sections: RecentSections): RecentSections => {
  if (!IS_DESKTOP) {
    return sections;
  }
  const room = Math.max(
    0,
    DESKTOP_RECENT_MAX - sections.needsYou.length - sections.pinned.length
  );
  return { ...sections, recent: sections.recent.slice(0, room) };
};

const orderOf = (sections: RecentSections) =>
  SECTIONS.map(
    ({ id }) => `${id}:${sections[id].map((row) => row._id).join()}`
  ).join("|");

/**
 * Rows stay where they are while the mouse is over the list or a row's menu
 * is open, so a click never lands on a thread that just moved there. Leaving
 * is watched on the document: a closing menu swallows `pointerleave`.
 */
const useHoldOrder = (list: RefObject<HTMLElement | null>) => {
  const { hold, release } = useRecentThreads();
  const [inside, setInside] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const holding = inside || menuOpen;

  useEffect(() => {
    if (!holding) {
      return;
    }
    hold();
    return release;
  }, [hold, holding, release]);

  useEffect(() => {
    if (!inside) {
      return;
    }
    const onMove = (event: globalThis.PointerEvent) => {
      if (!list.current?.contains(event.target as Node)) {
        setInside(false);
      }
    };
    const onLeaveWindow = () => setInside(false);
    document.addEventListener("pointermove", onMove);
    document.documentElement.addEventListener("pointerleave", onLeaveWindow);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener(
        "pointerleave",
        onLeaveWindow
      );
    };
  }, [inside, list]);

  const onPointerEnter = useCallback((event: PointerEvent) => {
    // A touch has no hover: it would hold the list until the next tap.
    if (event.pointerType !== "touch") {
      setInside(true);
    }
  }, []);
  return { onMenuOpenChange: setMenuOpen, onPointerEnter };
};

const RecentList = ({
  onNavigate,
  sections,
}: {
  onNavigate: () => void;
  sections: RecentSections;
}) => {
  const { activeKey } = useRecentThreads();
  const list = useRef<HTMLDivElement>(null);
  const { onMenuOpenChange, onPointerEnter } = useHoldOrder(list);
  useFlip(list, orderOf(sections));

  // J / K can move past the fold.
  useEffect(() => {
    if (activeKey) {
      list.current
        ?.querySelector("li [aria-current=page]")
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [activeKey]);

  return (
    <nav aria-label="Your threads">
      <SidebarGroup
        className="gap-3"
        onPointerEnter={onPointerEnter}
        ref={list}
      >
        {IS_DESKTOP ? (
          <section>
            <SidebarGroupLabel asChild>
              <h2>{RECENT_LABEL}</h2>
            </SidebarGroupLabel>
            <SidebarMenu>
              {flattenSections(sections).map((thread: RecentThread) => (
                <RecentRow
                  active={thread.key === activeKey}
                  key={thread._id}
                  onMenuOpenChange={onMenuOpenChange}
                  onNavigate={onNavigate}
                  thread={thread}
                />
              ))}
            </SidebarMenu>
          </section>
        ) : (
          SECTIONS.map(({ id, label }) =>
            sections[id].length > 0 ? (
              <section key={id}>
                <SidebarGroupLabel asChild>
                  <h2 data-flip={id}>{label}</h2>
                </SidebarGroupLabel>
                <SidebarMenu>
                  {sections[id].map((thread: RecentThread) => (
                    <RecentRow
                      active={thread.key === activeKey}
                      key={thread._id}
                      onMenuOpenChange={onMenuOpenChange}
                      onNavigate={onNavigate}
                      thread={thread}
                    />
                  ))}
                </SidebarMenu>
              </section>
            ) : null
          )
        )}
        {/* Stays in view at the bottom while the list scrolls under it. */}
        <Link
          className={cn(
            "text-fg-3 hover:text-foreground focus-visible:ring-sidebar-ring max-nav:h-9 bg-sidebar in-data-[slot=popover-content]:bg-popover -mt-2 flex h-7.5 shrink-0 items-center rounded-md pr-2 pl-[33px] text-sm outline-none focus-visible:ring-2",
            // Desktop: a short list, so the link sits under it.
            !IS_DESKTOP && "sticky bottom-0 z-1"
          )}
          onClick={onNavigate}
          to="/threads"
        >
          {IS_DESKTOP ? "All tasks" : "All threads"}
        </Link>
      </SidebarGroup>
    </nav>
  );
};

/** The rail has no room for titles: one button opens the same list. */
const RailRecent = ({ sections }: { sections: RecentSections }) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { activeKey } = useRecentThreads();
  const waiting = sections.needsYou.length > 0;
  const unread = flattenSections(sections).some(
    (row) => row.unread && row.key !== activeKey
  );
  return (
    <SidebarGroup>
      <SidebarMenu>
        <SidebarMenuItem>
          <Popover onOpenChange={setOpen} open={open}>
            <SidebarMenuButton
              asChild
              isActive={open}
              tooltip={{ children: RECENT_LABEL }}
            >
              <PopoverTrigger aria-label={RECENT_LABEL}>
                <Icon icon={Clock01Icon} />
                <span>{RECENT_LABEL}</span>
              </PopoverTrigger>
            </SidebarMenuButton>
            <PopoverContent
              align="start"
              className="max-h-[70vh] w-[288px] scroll-pb-10 px-0 pt-2 pb-0"
              side="right"
            >
              <RecentList onNavigate={close} sections={sections} />
            </PopoverContent>
          </Popover>
          {waiting || unread ? (
            <span className="bg-brand pointer-events-none absolute top-1 right-1 size-1.5 rounded-full" />
          ) : null}
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
};

/** The viewer's threads under the navigation (DESIGN.md 8.3). */
export const RecentThreads = () => {
  const { sections: all } = useRecentThreads();
  const sections = useMemo(() => all && sidebarSections(all), [all]);
  const { isMobile, setOpenMobile, state } = useSidebar();
  const closeDrawer = useCallback(() => setOpenMobile(false), [setOpenMobile]);
  if (!sections || flattenSections(sections).length === 0) {
    return null;
  }
  return state === "collapsed" && !isMobile ? (
    <RailRecent sections={sections} />
  ) : (
    <RecentList onNavigate={closeDrawer} sections={sections} />
  );
};
