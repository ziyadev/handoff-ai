# Agents use a web browser

Status: built (desktop app only). Code: `packages/runtime/src/browser-spec.ts`
(what a turn gets), `packages/runtime/src/local/browser.ts` (the window, the
MCP server, the routes), `packages/backend/convex/browser.ts` and
`browserModel.ts` (settings, prompt line, thread line), the web UI in
`apps/web/src/components/connections/browser-section.tsx` and the role peek
(`role-profile.tsx`, "Web browser").

## What the user gets

- **Per agent:** "Can use the web browser" in the agent's peek (Team →
  agent → Web browser). It is on by default for the Research and Marketing
  starter teams, and for described agents whose work is on the web (social
  media, competitors, prices, "look up…"). It is off for the others.
- **Settings → Connections → Web browser:** the browser in use (Chrome, Edge,
  Brave or Chromium), whether it is open, **Open Handoff browser** (to log in
  to sites once: the profile keeps the logins), **Install Chromium** when the
  computer has no browser, and **Agents use**: one of three modes, listed
  below.
- **In the thread:** one line per site and session, for example "Marketing used
  the browser · opened instagram.com". While it works, the session's activity
  shows "Browsing instagram.com". Screenshots are saved under
  `<dataDir>/presented/browser/` and the agent links them, so they show as
  presented files.
- **Safety:**
  - The prompt line tells the agent to stop and ask first, through the
    thread's question card, before it submits anything that sends, posts,
    publishes, buys, pays, books or deletes. Under "Never ask", it acts only
    when the task clearly asks for it.
  - It also asks the agent to tell the user to log in, instead of typing
    passwords.
  - A read-only role, or a plan turn, gets only the tools that look:
    navigate, snapshot, screenshot, tabs, console and network. Every tool
    that clicks, types or uploads is denied by name.
  - `browser_run_code_unsafe` is never offered.

## The three modes ("Agents use")

| Mode                          | What it is                                                                                                                                                                                                                                             | Works with                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| **Handoff browser** (default) | Handoff starts the computer's Chrome or Edge (or Playwright's Chromium) with its own profile under `<dataDir>/browser/profile`, in a visible window, with remote debugging on loopback. Agents drive it through Playwright MCP.                        | Every CLI: Claude Code, Codex, GitHub Copilot, Gemini CLI, Antigravity, Cursor |
| **Your Chrome**               | Playwright MCP attaches to the user's everyday Chrome (`--cdp-endpoint remote-debugging://chrome`, Chrome 144+). This needs remote debugging allowed once at `chrome://inspect/#remote-debugging`, and Chrome asks the user to allow each connection.  | Every CLI                                                                      |
| **Claude in Chrome**          | Claude Code runs get `--chrome`: Anthropic's Claude in Chrome extension in the user's Chrome. This needs extension 1.0.36+ and a claude.ai login. An API key, Bedrock, Vertex and WSL don't work. Agents on other CLIs keep using the Handoff browser. | Claude Code only                                                               |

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
- **Claude in Chrome only:** best UX for Claude Code users who already have
  the extension, but Claude Code only and not usable with an API key. It is
  offered as a mode, not as the base.
- **Each CLI's own browser tool** (Codex, Gemini and Antigravity have
  experimental ones): different behaviour per harness, with no shared
  profile and no common safety rules.
- **Playwright's `--extension` mode** (the "Playwright MCP Bridge" Chrome
  extension): drives the user's Chrome without remote debugging, but needs
  an extension install and a tab picker for each connection. "Your Chrome"
  through `remote-debugging://chrome` gets the same result with no install
  on Chrome 144+.

## Not covered or untested

- **Cloud (non-desktop) workers have no browser.** The toggle and the
  Connections row only show in the desktop app.
- **Claude in Chrome** with `-p` / `--strict-mcp-config`: the flag is passed
  as documented, but it couldn't be tested here (no extension, and no
  claude.ai login in CI).
- **Your Chrome** depends on the user allowing remote debugging in Chrome
  144+. If they haven't, the agent's first browser call fails with
  Playwright's error, and the Connections row explains the setup.

## Sources

- Claude Code + Chrome: <https://code.claude.com/docs/en/chrome>
- Playwright MCP: <https://github.com/microsoft/playwright-mcp>
- Chrome DevTools MCP: <https://github.com/ChromeDevTools/chrome-devtools-mcp>
- Chrome remote-debugging auto-connect (Chrome 144+):
  <https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session>
- Chrome 136 remote debugging change:
  <https://developer.chrome.com/blog/remote-debugging-port>
