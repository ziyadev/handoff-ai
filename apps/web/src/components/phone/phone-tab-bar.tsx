import {
  CheckmarkCircle02Icon,
  DashboardSquare01Icon,
  Message01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback } from "react";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useSidebar } from "#/components/ui/sidebar.tsx";
import { useNavCounts } from "#/lib/nav-counts.ts";

// Handoff on your phone (lib/phone.ts): what you do from the couch while
// the computer works. DESIGN.md 4.2's bottom tab bar with three jobs, Chat,
// Approvals and Apps, and More for the rest; 56px rows, big icons.

const ITEM_CLASS =
  "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[13px] text-fg-3 transition-colors active:bg-surface-2";

/** Approvals waiting: a count on the tab, not just a dot. */
const BADGE_MAX = 99;

const badgeText = (count: number): string =>
  count > BADGE_MAX ? `${BADGE_MAX}+` : String(count);

const TabIcon = ({ count, icon }: { count?: number; icon: AppIcon }) => (
  <span className="relative">
    <Icon className="size-5" icon={icon} />
    {count && count > 0 ? (
      <span
        className="bg-brand text-fg-inv ring-background absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-semibold ring-2"
        data-phone-badge=""
      >
        {badgeText(count)}
      </span>
    ) : null}
  </span>
);

export const PhoneTabBar = () => {
  const { pathname, search } = useLocation();
  const { setOpenMobile } = useSidebar();
  const counts = useNavCounts();
  const openMore = useCallback(() => setOpenMobile(true), [setOpenMobile]);
  const approvals = counts?.pendingApprovals ?? 0;
  const onApprovals =
    pathname === "/inbox" &&
    (search as { filter?: string }).filter === "approvals";
  const onChat = pathname === "/dashboard" || pathname.startsWith("/chat");
  const onApps = pathname === "/apps" || pathname.startsWith("/artifacts");
  return (
    <nav
      aria-label="Phone"
      className="bg-background fixed inset-x-0 bottom-0 z-[5] flex border-t pb-[env(safe-area-inset-bottom)]"
    >
      <Link
        aria-current={onChat ? "page" : undefined}
        className={cn(ITEM_CLASS, onChat && "text-foreground")}
        to="/dashboard"
      >
        <TabIcon icon={Message01Icon} />
        Chat
      </Link>
      <Link
        aria-current={onApprovals ? "page" : undefined}
        aria-label={
          approvals > 0 ? `Approvals, ${approvals} waiting` : "Approvals"
        }
        className={cn(ITEM_CLASS, onApprovals && "text-foreground")}
        search={{ filter: "approvals" }}
        to="/inbox"
      >
        <TabIcon count={approvals} icon={CheckmarkCircle02Icon} />
        Approvals
      </Link>
      <Link
        aria-current={onApps ? "page" : undefined}
        className={cn(ITEM_CLASS, onApps && "text-foreground")}
        to="/apps"
      >
        <TabIcon icon={DashboardSquare01Icon} />
        Apps
      </Link>
      <button className={ITEM_CLASS} onClick={openMore} type="button">
        <TabIcon icon={MoreHorizontalIcon} />
        More
      </button>
    </nav>
  );
};
