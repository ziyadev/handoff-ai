// Agents using apps on the person's computer (docs/desktop.md), Convex's
// side. Pure module: the web app imports it too.
//
// Off for every agent until a person turns it on for that agent
// (agentRoles.setDesktopApps, a person-only mutation: no agent can turn it
// on for itself or another). Then, on the desktop app, the runtime adds the
// `desktop` MCP server to the agent's turns (packages/runtime/src/
// desktop-spec.ts), which enforces the rest: declared effects, Ask me first,
// Stop, and waiting while the person uses the computer.

/** The one harness prompt line for apps on the computer. */
export const DESKTOP_PROMPT_LINE =
  "Apps on this computer: the desktop_* tools read and use the person's own apps (desktop_apps, then desktop_snapshot for refs). Use them only when no connection or the browser can do it; say each action's effect honestly, and stop if the person says Stop.";

/** Whether this agent's turns get the person's apps (desktop app only). */
export const roleUsesDesktopApps = (
  role: { desktopApps?: boolean },
  onDesktop: boolean
): boolean => onDesktop && role.desktopApps === true;
