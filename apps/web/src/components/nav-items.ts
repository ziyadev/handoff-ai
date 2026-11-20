import type { LucideIcon } from "lucide-react";
import {
  ActivityIcon,
  BotIcon,
  CircleUserIcon,
  FolderKanbanIcon,
  GitPullRequestIcon,
  HistoryIcon,
  HouseIcon,
  InboxIcon,
  LayersIcon,
  MessagesSquareIcon,
  SettingsIcon,
  TerminalSquareIcon,
} from "lucide-react";
import { toast } from "sonner";

/** Settings sub-pages (DESIGN.md 10.2). */
export type SettingsPath =
  | "/settings/profile"
  | "/settings/preferences"
  | "/settings/appearance"
  | "/settings/security"
  | "/settings/workspace"
  | "/settings/members"
  | "/settings/permissions";

/** Routes under the `_app` layout. Keep in sync with `routes/_app/*.tsx`. */
export type AppPath =
  | "/dashboard"
  | "/inbox"
  | "/my-threads"
  | "/review"
  | "/runs"
  | "/threads"
  | "/projects"
  | "/agents"
  | "/harnesses"
  | "/views"
  | "/settings"
  | SettingsPath;

export interface NavItem {
  /** Second key of the `G`-then-key chord (DESIGN.md 8.3). */
  goKey?: string;
  icon: LucideIcon;
  label: string;
  to: AppPath;
}

export const homeNav: NavItem = {
  label: "Home",
  icon: HouseIcon,
  to: "/dashboard",
};

export const primaryNav: NavItem[] = [
  { label: "Inbox", icon: InboxIcon, to: "/inbox", goKey: "i" },
  { label: "My threads", icon: CircleUserIcon, to: "/my-threads", goKey: "m" },
  {
    label: "Needs review",
    icon: GitPullRequestIcon,
    to: "/review",
    goKey: "r",
  },
  { label: "Active runs", icon: ActivityIcon, to: "/runs", goKey: "a" },
];

export const workspaceNav: NavItem[] = [
  { label: "Threads", icon: MessagesSquareIcon, to: "/threads", goKey: "t" },
  { label: "Projects", icon: FolderKanbanIcon, to: "/projects", goKey: "p" },
  { label: "Agents", icon: BotIcon, to: "/agents", goKey: "g" },
  {
    label: "Harnesses",
    icon: TerminalSquareIcon,
    to: "/harnesses",
    goKey: "h",
  },
  { label: "Runs", icon: HistoryIcon, to: "/runs", goKey: "u" },
  { label: "Views", icon: LayersIcon, to: "/views", goKey: "v" },
];

export const settingsNav: NavItem = {
  label: "Settings",
  icon: SettingsIcon,
  to: "/settings/workspace",
  goKey: "s",
};

/** Every `G`-chord target, used by the shortcut hook and the hint toast. */
export const goTargets: NavItem[] = [
  ...primaryNav,
  ...workspaceNav.filter((item) => item.to !== "/runs"),
  settingsNav,
];

/** Page titles for breadcrumbs, keyed by path. */
export const pageTitle: Record<AppPath, string> = {
  "/dashboard": "Home",
  "/inbox": "Inbox",
  "/my-threads": "My threads",
  "/review": "Needs review",
  "/runs": "Runs",
  "/threads": "Threads",
  "/projects": "Projects",
  "/agents": "Agents",
  "/harnesses": "Harnesses",
  "/views": "Views",
  "/settings": "Settings",
  "/settings/profile": "Profile",
  "/settings/preferences": "Preferences",
  "/settings/appearance": "Appearance",
  "/settings/security": "Security",
  "/settings/workspace": "General",
  "/settings/members": "Members",
  "/settings/permissions": "Permissions",
};

/** Placeholder action for things that don't exist yet. */
export const notBuiltYet = (label: string) => {
  toast(`${label} isn't built yet`);
};
