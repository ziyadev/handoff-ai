import {
  BotIcon,
  CellularNetworkIcon,
  ComputerTerminal01Icon,
  Home03Icon,
  InboxIcon,
  MessageMultiple01Icon,
  Plug01Icon,
  RepeatIcon,
  Settings01Icon,
  SparklesIcon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons";
import type { ComponentType } from "react";
import { toast } from "sonner";
import { LeadMark } from "#/components/orchestrator/lead-mark.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";

/** Settings sub-pages (DESIGN.md 10.2). */
export type SettingsPath =
  | "/settings/profile"
  | "/settings/preferences"
  | "/settings/appearance"
  | "/settings/security"
  | "/settings/workspace"
  | "/settings/connections"
  | "/settings/members"
  | "/settings/permissions"
  | "/settings/api-tokens"
  | "/settings/mcp-server"
  | "/settings/ai-subscription"
  | "/settings/orchestrators"
  | "/settings/agent-roles"
  | "/settings/updates";

/** Routes under the `_app` layout. Keep in sync with `routes/_app/*.tsx`. */
export type AppPath =
  | "/dashboard"
  | "/inbox"
  | "/my-threads"
  | "/threads"
  | "/signals"
  | "/routines"
  | "/sessions"
  | "/agents"
  | "/orchestrators"
  | "/skills"
  | "/settings"
  | SettingsPath;

/** The page where coding agents, GitHub and MCP servers are connected. */
export const CONNECTIONS_PATH = "/settings/connections";

export type NavIcon = AppIcon | ComponentType<{ className?: string }>;

export const isAppIcon = (icon: NavIcon): icon is AppIcon =>
  Array.isArray(icon);

export interface NavItem {
  /** Second key of the `G`-then-key chord (DESIGN.md 8.3). */
  goKey?: string;
  /** A Hugeicons icon, or the brand mark for Orchestrators (the lead is Handoff). */
  icon: NavIcon;
  label: string;
  to: AppPath;
}

/** Always visible: the sidebar's rows and the mobile tab bar. */
export const primaryNav: NavItem[] = [
  { label: "Home", icon: Home03Icon, to: "/dashboard", goKey: "d" },
  { label: "Inbox", icon: InboxIcon, to: "/inbox", goKey: "i" },
  {
    // Home is the chat with the orchestrator; threads are tasks.
    label: "Tasks",
    icon: MessageMultiple01Icon,
    to: "/threads",
    goKey: "t",
  },
];

/** Behind "More": what the agents do on their own, for when you go looking. */
export const workspaceNav: NavItem[] = [
  { label: "Signals", icon: CellularNetworkIcon, to: "/signals", goKey: "a" },
  { label: "Routines", icon: RepeatIcon, to: "/routines", goKey: "u" },
  {
    label: "Sessions",
    icon: ComputerTerminal01Icon,
    to: "/sessions",
    goKey: "e",
  },
  {
    label: "Orchestrators",
    icon: LeadMark,
    to: "/settings/orchestrators",
    goKey: "o",
  },
  // The skills.sh marketplace: skills to give agent roles and orchestrators.
  { label: "Skills", icon: SparklesIcon, to: "/skills", goKey: "k" },
];

/**
 * Not in the sidebar, but with a `G` chord and a command-palette entry: your
 * own threads (a tab of Threads) and the settings pages visited most.
 */
export const shortcutNav: NavItem[] = [
  { label: "My threads", icon: UserCircleIcon, to: "/my-threads", goKey: "m" },
  {
    label: "Connections",
    icon: Plug01Icon,
    to: CONNECTIONS_PATH,
    goKey: "n",
  },
  {
    label: "Agent roles",
    icon: BotIcon,
    to: "/settings/agent-roles",
    goKey: "g",
  },
];

export const settingsNav: NavItem = {
  label: "Settings",
  icon: Settings01Icon,
  to: "/settings",
  goKey: "s",
};

/** A labelled group of pages in the desktop sidebar's "Agents & tools" menu. */
export interface NavSection {
  id: string;
  items: NavItem[];
  label: string;
}

const navByPath = (to: AppPath): NavItem => {
  const item = [...workspaceNav, ...shortcutNav].find(
    (entry) => entry.to === to
  );
  if (!item) {
    throw new Error(`No nav item for ${to}`);
  }
  return item;
};

/**
 * Pages the desktop app has no use for: signals come from vendors' webhooks,
 * and nothing on the internet can reach a computer's localhost.
 */
const DESKTOP_HIDDEN_NAV: ReadonlySet<AppPath> = new Set(["/signals"]);

/**
 * The desktop sidebar's "Agents & tools" menu (DESIGN.md 8.3, desktop): the
 * pages you set up or check now and then, kept out of the main list so the
 * sidebar is only Home, Inbox, Tasks, your tasks and your chats. Each one
 * also has a `G` chord and a command-palette entry.
 */
export const desktopToolSections: NavSection[] = [
  {
    id: "agents",
    label: "Agents",
    items: [
      navByPath("/settings/orchestrators"),
      navByPath("/settings/agent-roles"),
      navByPath("/skills"),
      navByPath("/sessions"),
    ],
  },
  {
    id: "workspace",
    label: "Workspace",
    items: [navByPath("/routines"), navByPath(CONNECTIONS_PATH)],
  },
];

/**
 * Desktop app rows: the selected row is a flat tint, like a native sidebar,
 * not a raised white card.
 */
export const DESKTOP_ROW_CLASS = IS_DESKTOP
  ? "data-[active=true]:bg-sidebar-accent data-[active=true]:shadow-none"
  : undefined;

/** Every `G`-chord target, used by the shortcut hook and the hint toast. */
export const goTargets: NavItem[] = [
  ...primaryNav,
  ...workspaceNav,
  ...shortcutNav,
  settingsNav,
].filter((item) => !(IS_DESKTOP && DESKTOP_HIDDEN_NAV.has(item.to)));

/** Page titles for breadcrumbs, keyed by path. */
export const pageTitle: Record<AppPath, string> = {
  "/dashboard": "Home",
  "/inbox": "Inbox",
  "/my-threads": "My threads",
  "/threads": "Tasks",
  "/signals": "Signals",
  "/routines": "Routines",
  "/sessions": "Sessions",
  "/agents": "Agent roles",
  "/orchestrators": "Orchestrators",
  "/skills": "Skills",
  "/settings": "Settings",
  "/settings/profile": "Profile",
  "/settings/preferences": "Preferences",
  "/settings/appearance": "Appearance",
  "/settings/security": "Security",
  "/settings/workspace": "General",
  "/settings/members": "Members",
  "/settings/permissions": "Permissions",
  "/settings/api-tokens": "API tokens",
  "/settings/mcp-server": "MCP server",
  "/settings/connections": "Connections",
  "/settings/ai-subscription": "AI subscription",
  "/settings/orchestrators": "Orchestrators",
  "/settings/agent-roles": "Agent roles",
  "/settings/updates": "About & updates",
};

/** Placeholder action for things that don't exist yet. */
export const notBuiltYet = (label: string) => {
  toast(`${label} isn't built yet`);
};
