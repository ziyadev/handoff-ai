# Agents use a web browser

Status: built (desktop app only). Code: `packages/runtime/src/browser-spec.ts`
(what a turn gets), `packages/runtime/src/local/browser.ts` (the window, the
MCP server, the routes), `packages/backend/convex/browser.ts` and
`browserModel.ts` (status, prompt line, thread line), and the web UI in
`apps/web/src/components/connections/browser-section.tsx`.

## What the user gets

- **Every agent has it.** There is no per-agent switch and no setting to
  pick a browser. On the desktop app, every run gets the `browser` MCP
  server; off the desktop app, none does.
- **Handoff picks the browser** (`BrowserService.ownBrowser`, checked at most
  every 10 seconds):
  1. **The user's own Chrome or Edge**, with their logins, when it allows
     remote debugging: its profile folder has a `DevToolsActivePort` file
     whose port answers. Playwright MCP then attaches with
     `--cdp-endpoint remote-debugging://chrome` (or `msedge`).
  2. Otherwise **the Handoff browser**: Handoff starts the computer's Chrome
     or Edge (or Playwright's Chromium) with its own profile under
     `<dataDir>/browser/profile`, in a visible window. When the computer has
     no browser, Chromium is downloaded the first time an agent needs one.
- **Settings → Connections → Web browser:** which one agents use ("Your
  Chrome" or "Handoff browser"), whether it is open, **Open browser** (to log
  in to sites once: the profile keeps the logins) and **Download now** when
  the computer has no browser.
- **In the thread:** one line per site and session, for example "Marketing used
  the browser · opened instagram.com". While it works, the session's activity
  shows "Browsing instagram.com". Screenshots are saved under
  `<dataDir>/presented/browser/` and the agent links them, so they show as
  presented files.
- **Safety is in code, not the prompt:**
  - The agent's **Ask me first** list (paying, posting, sending…) applies to
    the browser like everything else: the run stops and asks through the
    thread's question card.
  - A plan turn, or a read-only role, gets only the tools that look:
    navigate, snapshot, screenshot, tabs, console and network. Every tool
    that clicks, types or uploads is denied by name.
  - `browser_run_code_unsafe` is never offered.
  - The prompt gets one short line: the tools exist, the logins are the
    user's, and a password or CAPTCHA is theirs to do.

## Migration

- The per-agent switch (`agentRoles.browser`) is ignored and cleared by the
  `dropRoleBrowserFlag` migration (part of `migrations:runAll`).
- The old "Agents use" setting (`<dataDir>/browser/settings.json`: handoff,
  my-chrome or claude-chrome) is deleted when the runtime starts. Claude in
  Chrome (`--chrome`) is no longer passed: it worked for Claude Code only.

## Playwright MCP 0.0.88: ways to reach the user's browser

| Option                                             | What it needs                                                                                                                 | Used                                       |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `--cdp-endpoint remote-debugging://chrome\|msedge` | Chrome/Edge 144+ with remote debugging allowed once at `chrome://inspect/#remote-debugging` (it writes `DevToolsActivePort`). | Yes, whenever the file's port answers      |
| `--extension` (Playwright MCP Bridge)              | An extension install, and the user approves each connection in a tab picker.                                                  | No: an install and a click per connection  |
| `--cdp-endpoint http://127.0.0.1:<port>`           | A browser started with `--remote-debugging-port`. Chrome 136+ refuses this on the default profile.                            | Yes, for the Handoff browser's own profile |
| `--user-data-dir` / `--storage-state`              | Playwright launches the browser itself with that profile or cookie file.                                                      | No: the window must outlive one server     |

There is no way to attach to the user's everyday Chrome without either the
chrome://inspect allowance or the extension, so Handoff uses it when it is
allowed and falls back to its own window otherwise. The Handoff window is
always available and keeps its own logins.

## Decision

**One Playwright MCP server, run by Handoff, and passed to each harness
through the MCP plumbing it already has.** Why:

- **It works for every harness.** Every CLI Handoff runs can talk to an HTTP
  MCP server, and `packages/runtime/src/mcp.ts` already writes each one's
  config:
  - Claude: `--mcp-config` + `--strict-mcp-config`
  - Copilot: `--additional-mcp-config`
  - Codex: `-c mcp_servers.*`, with the header value in an env var
  - Gemini: system settings + `--allowed-mcp-server-names`
  - Antigravity: `mcp_config.json`
  - Cursor: `mcp.json` + `--approve-mcps`

  The browser is one more server, `browser`, with its own bearer token and
  its own allow and deny lists. No harness needs a separate install.
- **Playwright MCP (`@playwright/mcp`, Microsoft, Apache-2.0)** gives
  accessibility-snapshot based actions. These work without a vision model
  and are the same on every OS. It speaks streamable HTTP (`/mcp`) and
  attaches over CDP (`--cdp-endpoint`). It runs under the bun Handoff already
  bundles (Node 20+ is the documented minimum; bun works). It is pinned exactly
  (`0.0.88`) and copied with `playwright` and `playwright-core` (about 20 MB,
  plain JS) into `resources/browser-tools/` by `build-resources.ts` for
  every target. There is no `npx` at run time.
- **Handoff launches Chrome itself and Playwright attaches over CDP.** This
  is better than letting Playwright launch the browser:
  - The window outlives one MCP server and one turn.
  - "Open Handoff browser" opens it for the user to log in.
  - The remote-debugging port is fixed and saved (`browser/state.json`,
    from 19222), and the MCP server reconnects after the user closes and
    reopens the window. This was checked by hand.
  - Chrome is only started on the first `tools/call`. Listing tools, which
    every turn does, opens nothing.
  - Chrome 136+ refuses remote debugging on the default profile, so the
    Handoff profile is a separate `--user-data-dir`. That is also what keeps
    agents out of the user's own cookies unless they choose "Your Chrome".
  - On Windows, Chrome decides whether a profile is its default one by
    looking up `%LOCALAPPDATA%` through the shell, which expands
    `%USERPROFILE%`. If USERPROFILE points at a home without
    `AppData\Local` (the e2e's stand-in home, a redirected home), the
    lookup fails, Chrome treats even a separate `--user-data-dir` as the
    default profile and never opens the port. Chrome therefore starts with
    the USERPROFILE that `LOCALAPPDATA` belongs to (`chromeEnv`).
  - Chrome's warnings go to `<dataDir>/logs/chrome.log`. A start that fails
    logs Chrome's reason, and Settings shows it.
- **The runtime proxies `/browser/mcp`.** The Playwright server listens on a
  random loopback port. Harnesses get `http://127.0.0.1:<runtime>/browser/mcp`
  with a token derived from the service secret, so another local process
  can't drive the browser. Redaction removes the token from transcripts.
- **Shared browser context** (`--shared-browser-context`): agents running at
  the same time share the window and its logins, and each gets its own tab.
  The prompt tells them to open their own tab.
- **Linux without a display** (a server, CI): the window starts headless.

### Alternatives considered

- **Chrome DevTools MCP** (`chrome-devtools-mcp`, Google): strong for
  debugging (performance traces, network), with `--autoConnect` for Chrome
  144+. Its tools are lower level and Chrome only (no Edge or Chromium
  fallback story). Playwright MCP's snapshot tools are a better fit for
  "open a site, read it, fill a form". It could be added later as a second
  server for developer roles.
- **Claude in Chrome:** best UX for Claude Code users who already have
  the extension, but Claude Code only and not usable with an API key. It was
  a mode once; it was dropped with the "Agents use" picker.
- **Each CLI's own browser tool** (Codex, Gemini and Antigravity have
  experimental ones): different behaviour per harness, with no shared
  profile and no common safety rules.
- **Playwright's `--extension` mode** (the "Playwright MCP Bridge" Chrome
  extension): drives the user's Chrome without remote debugging, but needs
  an extension install and a tab picker for each connection. "Your Chrome"
  through `remote-debugging://chrome` gets the same result with no install
  on Chrome 144+.

## Not covered or untested

- **Cloud (non-desktop) workers have no browser.** The Connections row only
  shows in the desktop app.
- **The user's own Chrome** was tested with a stand-in `DevToolsActivePort`
  and port, not a real Chrome 144+ with the chrome://inspect allowance.
  Chrome may still ask the user to allow the first connection.

## Sources

- Claude Code + Chrome: <https://code.claude.com/docs/en/chrome>
- Playwright MCP: <https://github.com/microsoft/playwright-mcp>
- Chrome DevTools MCP: <https://github.com/ChromeDevTools/chrome-devtools-mcp>
- Chrome remote-debugging auto-connect (Chrome 144+):
  <https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session>
- Chrome 136 remote debugging change:
  <https://developer.chrome.com/blog/remote-debugging-port>
