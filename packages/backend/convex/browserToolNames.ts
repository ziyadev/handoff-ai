// The orchestrator's browser tools and how much of a page each call returns
// (orchestratorBrowser.ts). Its own module so the pure history module
// (orchestratorHistory.ts) can give them their room without importing the
// browser client.

/** Page snapshots are what the agent reads: more room than other MCP results. */
export const BROWSER_RESULT_MAX = 16_000;

/**
 * The tools an orchestrator gets: looking, tabs, and acting on a page.
 * Not the sign-in request (it waits on a helper run's card; an
 * orchestrator asks the person with request_human instead), nor code.
 */
export const ORCHESTRATOR_BROWSER_TOOLS: readonly string[] = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_snapshot",
  "browser_take_screenshot",
  "browser_tabs",
  "browser_wait_for",
  "browser_click",
  "browser_type",
  "browser_fill_form",
  "browser_select_option",
  "browser_press_key",
  "browser_hover",
  "browser_handle_dialog",
];
