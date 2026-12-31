# Agents use the Browser

Status: built (desktop app only). There is one browser: **the Browser**, the
person's own Chrome (or Edge, Brave, another Chromium) with Handoff's
extension. There is no window of Handoff's own and nothing to pick.

Code: `packages/runtime/src/browser-spec.ts` (what a turn gets),
`packages/runtime/src/browser-guard.ts` (what the proxy lets through),
`packages/runtime/src/local/browser.ts` (the proxy, one Playwright MCP
server per tab group, the routes, the reports to Convex),
`packages/runtime/src/local/browser-extension.ts` (the bridge to the
extension and the relay Playwright MCP attaches to),
`packages/runtime/src/local/browser-request-check.ts` (the request check,
PDFs saved instead of shown), `packages/runtime/src/local/browser-downloads.ts`
(downloads and PDF text), `packages/runtime/src/local/browser-banner.ts`
(the agent banner), `packages/runtime/src/browser-notes.ts` (what the agent
is told when a page hangs, opens a tab or downloads), the extension in
`apps/extension` (MV3), `packages/backend/convex/browser.ts` (Settings),
`browserTabs.ts` / `browserTabsModel.ts` (a thread's tabs and the
"not connected" card), `browserModel.ts` (prompt line, thread line), and the
web UI in `apps/web/src/components/connections/browser-section.tsx`,
`apps/web/src/components/thread/browser-connect-card.tsx` and
`apps/web/src/components/thread/browser-tabs.tsx`.

## Setup (Settings > Connections > Browser)

Handoff never reads the person's passwords and never reads or copies their
cookies: pages are driven the way a person would, through the extension.
Pairing is a token, nothing more.

1. **Install the Handoff extension.** Until it is in the Chrome Web Store,
   the desktop app bundles it (`resources/browser-extension`, built by
   `apps/desktop/scripts/build-resources.ts` from `apps/extension`; the
   store-ready `resources/handoff-extension.zip` comes with it). "Open
   extensions page" opens `chrome://extensions` (or `edge://`, `brave://`)
   and shows the folder: Developer mode, Load unpacked, that folder. The
   manifest's `key` gives the unpacked copy a fixed id
   (`akedahibbieakggafecdbklnnbhfbfij`); a store listing's id joins
   `EXTENSION_IDS`.
2. **Turn it on** in the extensions list.
3. **Connect.** The runtime makes a fresh pairing token
   (`<dataDir>/browser/extension.json`, owner-only) and opens the
   extension's pairing page in the person's browser with the token in the
   address's fragment (never sent to a server). The extension keeps it
   only when Handoff on this computer welcomes it; a page that opens the
   pairing page with made-up values changes nothing.
4. **The check** (`ExtensionBridge.check`): connected; opens a tab in a
   group named "Handoff check"; reads that page; and the profile keeps
   sign-ins (the check page's own cookie comes back from the browser by
   itself; nothing reads the browser's cookies). Settings shows
   **Connected** or **Not connected**, "Connected · working" after a check,
   or one line on what to fix (connect it, turn it on, a private window, a
   profile that keeps no sign-ins). The check tab closes.

The extension connects again by itself when Chrome starts, or within half
a minute. Disconnect forgets the pairing.

**Pairing and the local connection.** The runtime listens on 127.0.0.1
only, on the first free port of 47811–47815. `/extension` takes only the
extension's `chrome-extension://<id>` origin with the paired token (any
website's origin is refused before a WebSocket opens; a wrong token is
closed). Playwright MCP reaches the Browser at `/relay/<group>`, which
takes only local programs (a page always sends an Origin) with a token made
fresh each run. Pairing again stops the old token. The relay refuses
`Storage.*` (cookies), and never closes the browser or changes its settings.
The extension's permissions are `debugger`, `tabs`, `tabGroups`, `storage`,
`alarms` and `downloads`: no `cookies`.

## When the Browser isn't connected

Enforced in the runtime's proxy, not in a prompt:

- `tools/list` still answers (the tools are there), but every `tools/call`
  is refused while the Browser isn't connected (a paired one gets 3 s to
  come back, as when Chrome restarts). The agent gets a tool error,
  `BROWSER_NOT_CONNECTED_TEXT`: nothing was opened, tell the person, don't
  reach the site another way, try again once it's connected. The result's
  `_meta` carries `handoff/browserNotConnected: true` for code. Nothing
  falls back to another browser. A call the gate refuses anyway (a look
  turn's click, Ask me first) is refused for that first.
- The runtime tells Convex (`POST /browser/report`, bearer service secret,
  `{kind: "not-connected", key, session}`). The thread gets one
  `browser-connect` card by the agent whose call it was (one per thread per
  10 minutes, however many calls fail): "Connect the Browser so Marketing
  can open websites", with **Open Settings › Browser**. The card follows the
  Browser's status live; once it is connected it turns into "The Browser is
  connected" with **Try again**, which writes to the thread so the agents go
  on.

## Tab groups and the thread's Tabs

Every agent of a thread, the Home chat's or a task's lead (Convex,
`X-Handoff-Group-*` headers from `orchestratorBrowser.ts`) and its worker
sessions (`RunStartInput.browserGroup`, set by `threadRuns.ts`), uses one
tab group for that thread, titled after it: "HND-12 Post on X", or
"Handoff · <chat title>". One Playwright MCP server runs per group
(`--cdp-endpoint` on the relay), and the relay answers for that group's
tabs only: an agent never sees or touches the person's other tabs (the
extension refuses any tab it didn't open for an agent, and tabs those
open). A popup or `target=_blank` tab an agent's page opens joins its
group. A group nobody used for ten minutes is folded and its server
stopped; its tabs stay for the person to look at.

The runtime reports each group's tabs to Convex (`{kind: "tabs", key, tabs,
acted}`, debounced 400 ms, only while connected): Chrome's tab id, title,
address and icon, from the extension's tab events, and the tab the last
call acted on (from the proxy's own record of the call). Convex keeps them
per thread (`browserTabs`, at most 40, closed ones going first). The chat's
and the thread's header show **Tabs · N** next to the folder: each tab's
icon, title and address, **Now on** for the tab an agent acted on in the
last two minutes, and the closed ones struck through. A click on an open
tab brings it to the front in Chrome (`browserTabs.focusTab` →
`/browser/tab/focus` → the extension's `tab.activate`, only a tab of that
thread's group). The query is bounded and reactive.

## What the user gets

- **Every agent has it.** On the desktop app, every run gets the `browser`
  MCP server; off the desktop app, none does. Handoff's own agents in
  Convex (the lead of a Home chat, a task or a routine, and team leads) get
  the same server too (`orchestratorBrowser.ts`): each turn lists its tools
  from the runtime's `/browser/mcp` and calls them there, with the token for
  its access (Plan only looks; a person's unused yes for
  `{kind: "mcp_write", tool: "browser"}` is `approved`; else `act`). One MCP
  session per agent of a thread is kept across its turns
  (`browserSessions`), so its tab stays its own. The step shows live
  ("Opening x.com"), and the thread gets "used the browser · opened x.com".
  An orchestrator gets no `browser_request_signin` wait: at a sign-in it
  asks the person with request_human. Convex can't read the snapshot files
  Playwright saves, so it sends `X-Handoff-Inline-Files: 1` and the proxy
  puts them in the answer.
- **Each agent works in its own tab** of its thread's group. Before a
  session's first action the proxy opens a fresh tab unless the current one
  is blank or a page an agent left (idle for 15 s). The tab an agent drives
  shows a small "Handoff agent at work · clicked “Say hi”" banner (through
  the extension's debugger, hidden from the accessibility tree so it never
  shows in snapshots, removed before the agent's own screenshots, gone 20 s
  after its last action). A screenshot brings the agent's tab to the front
  first: Chrome doesn't paint a background tab.
- **Two agents at once.** A "look" call's request check covers the calling
  agent's own tab (and tabs that open during the call), never another
  agent's. When two tabs are on the same page, the proxy tells them apart by
  a mark it sets in the agent's tab through Playwright (`TAB_MARK`).
- **In the thread:** one line per site and session, for example "Marketing
  used the browser · opened instagram.com", once a call's answer says the
  tab is on that site (Playwright MCP's "Page URL" line): a refused call
  (not connected, a gate's no) opened nothing and gets no line. Screenshots are saved under
  `<dataDir>/presented/browser/` and the agent links them, so they show as
  presented files.
- **Safety is in code, not the prompt.** Each turn gets a bearer token for
  its access (`look`, `act` or `approved`), and the proxy enforces it on
  every `tools/call`:
  - A plan turn, or a read-only role (`look`), may only call the tools that
    look: navigate, snapshot, screenshot, tabs, console and network.
  - **Ask me first, declared (schema level).** The proxy adds `effect`
    (`"look"` or `"change"`), and for a change `summary` and `ask_first`, to
    every acting tool's schema and strips them before Playwright sees the
    call. A change on the person's Ask me first list is refused with the
    site and the summary, telling the agent to call request_approval; a
    person's yes gives the next turn the `approved` token
    (`PERSON_APPROVED_MARK`).
  - **What the page sends (network level).** The bridge turns on CDP
    `Fetch` for the agents' own tabs and their cross-site frames, through
    the extension's debugger. While a call that said `"look"` runs, and
    1.5 s after, a request that changes state (`requestVerdict`: POST, PUT,
    PATCH, DELETE, except a GraphQL read, a cross-site beacon) is failed
    before it leaves the browser, and the call's answer says what was held
    back. The person's tabs are never touched.
  - `browser_run_code_unsafe` is never offered or forwarded.
  - The prompt gets one short line: the tools drive the Browser, the person's
    own Chrome with their logins; at a sign-in the agent calls
    `browser_request_signin` and never types or asks for a password.

## Sign-in

When a page wants a sign-in, the agent hands it to the person and waits;
it never sees, types or asks for a password.

1. **The wall is spotted by the page, not a site list.** After every
   call the proxy looks at the agent's tab (`PAGE_FIELDS_SCRIPT`): a
   visible password field, a one-time-code field
   (`autocomplete="one-time-code"`) or a short numeric code box. On such a
   page the call's answer gets a "Sign-in needed" note, and
   `browser_type` / `browser_fill_form` are refused ("nothing was typed").
2. **The agent asks with a tool.** `browser_request_signin` (`site`,
   `reason`; required by its schema) is in every turn's tool list, look
   turns included; the proxy answers it itself, never Playwright. The
   request is held open (an SSE answer with a keepalive every 15 s), so
   the run pauses in the same turn, the same tab.
3. **Handoff shows it.** The agent's tab comes to the front with a banner
   ("Sign in to … here · your agent is waiting and never sees your
   password"). The runtime reports the request on an `items` run callback
   (`signin`, keyed by the `X-Handoff-Session` header the turn's MCP
   config carries); Convex posts one `browser-signin` card in the thread
   ("Sign in to instagram.com so Marketing can continue", with the reason)
   and the agent shows as needing you.
4. **The person signs in** in that tab, 2FA included, then presses "I'm
   signed in": Handoff never reads a cookie to find out by itself. "Show
   the tab" brings the tab forward again (its window in front).
5. **The agent goes on.** Its call answers "signed in: go on in the same
   tab", and the card closes to "Signed in to …". The sign-in stays in the
   person's Chrome for later runs. "Not now", or no sign-in within 10 minutes,
   answers "stop using this site, finish what you can, and say it needs a
   sign-in"; the run ending while it waits cancels it.
6. **No loop.** After "Not now" or a time-out, the same run (MCP session)
   asking again for that site is refused at once, with no new card: the
   person isn't shown card after card. Their next message starts a new
   run, which may ask again.

The same tool covers a check only a person can pass in front of a page (a
CAPTCHA, "confirm you're human", a block page): the agent never tries to
solve or get around it; the person does it in the tab and presses "I'm
signed in", under the same no-loop rule.

The call waits up to 10 minutes. Codex (`tool_timeout_sec`) and Gemini
(`timeout`) are given 11 minutes for the browser server. Claude Code
(`MCP_TOOL_TIMEOUT`), Copilot, Cursor and Antigravity use their own
defaults; a harness that gives up first just sees the call fail, and the
card ends when the run does.

## Pages that hang, popups, downloads and PDFs

Pages don't always behave like pages. The proxy handles four cases in
code, with general rules (no site lists), on top of what Playwright MCP
already does, and adds a plain note to the call's answer so the agent can
go on. The words are in `browser-notes.ts`.

- **A page that never loads.** Playwright MCP gives up on a navigation
  after 30 s (`--timeout-navigation`, `NAVIGATION_TIMEOUT_MS`; its default
  is 60 s). Its "TimeoutError … navigating to" becomes "### Page didn't
  load: … didn't finish loading within 30 s, so Handoff stopped it", and
  the load really is stopped (CDP `Page.stopLoading` on the agent's tab,
  through the extension's debugger: Playwright can't act on a tab
  mid-navigation), so the tab stays on the page before and doesn't change
  under the agent later. A page whose main document came but whose images
  or scripts never finish is already fine: Playwright waits 5 s for `load`
  and answers.
- **A click whose page never loads** went through: Playwright's "waiting
  for scheduled navigations to finish" timeout becomes a result, not an
  error: "The click went through, but the page it opened hasn't finished
  loading … Don't do it again" (so an order isn't placed twice).
- **A page that freezes** (a script that never yields). A click it never
  answers says so ("it's unknown whether the click counted: take a
  snapshot to check"). Every call has a deadline in the proxy
  (`CALL_DEADLINE_MS`, 60 s, longer for a `browser_wait_for` that asks
  for more): past it, or when Playwright's own wait runs out with no call
  log, the frozen tab is closed (the extension's `chrome.tabs.remove`
  works on a hung renderer; only ever one of the agent's own tabs, found by
  its address),
  the session gets a fresh tab (`browser_tabs new`), and the agent is told
  "it froze. Handoff closed that tab and gave you a new, empty one". Without
  that, Playwright's calls on the frozen tab, and every later call of the
  session, would wait behind each other. The proxy's own calls to
  Playwright (tab lists, the tab mark) time out after 10 s.
- **Every call is bounded end to end.** Besides Playwright's deadline,
  the proxy bounds the whole call, getting the server and the tab ready
  and the checks after it included (`proxyDeadlineMs`: the call's deadline
  plus 10 s): past it the agent gets a tool error ("The browser
  didn't answer within 70 s … take a snapshot to check"). On the
  Convex side, a chat's or a task's own agent bounds each call
  (`BROWSER_CALL_MAX_MS`, 75 s, under the model's 90 s silence clock) and
  never past what its turn has left minus 20 s; a call is also cancelled
  the moment the turn stops (Stop, the turn's own clocks), so no fetch
  outlives its turn. A call that times out is a tool error the agent reads
  and goes on from, never a turn stuck in "Thinking…".
- **Work longer than one turn goes on.** A turn has 12 steps and
  3.5 minutes. When it reaches its forced last steps, or has under 45 s
  left (`TURN_WRAP_UP_MS`, checked between steps so a call is never cut
  off mid-way), while its last step was doing work (a browser call, not
  saying or waiting), it ends cleanly and the next turn starts at once
  with a `turn-continue` event ("Go on from where it stopped: do not
  repeat what is already done"). After 6 such turns in a row the work pauses with a note
  ("needed more than 6 rounds of steps in a row") and Try again; a turn
  that dies twice in a row without finishing (the watchdog) ends with a
  note and Try again instead of starting over unseen. While a step runs,
  the chat shows it with its elapsed time once it passes 10 s ("Opening
  shop.example · 24s").
- **Popups and new tabs.** Playwright MCP already tracks every page of the
  context and lists it, and `browser_tabs select` switches to it; the
  network check already treats a tab opened during an agent's call as the
  agent's. What was missing is telling the agent: Playwright doesn't switch
  to a popup, and its list is easy to miss. The proxy remembers the tabs
  each session last saw, and when a call's answer lists more (a page's tab
  opens last), it adds "### New tab: 3: Popup page (url). Your tab is still
  the one before. To read or use the new one, switch to it with
  browser_tabs (action "select", its index)". A tab another agent opened at
  the same moment would be named too (the list has no ids).
- **Downloads.** Through the extension Chrome can't be told where to save
  (that needs a browser-level DevTools connection), so an agent tab's
  download is followed instead: its `Page.downloadWillBegin` names it, the
  extension matches Chrome's finished download (`chrome.downloads`, only
  downloads started in an agent's tab) and tells the runtime where Chrome
  saved it. The runtime copies it under its own name to
  `<dataDir>/presented/browser/downloads/` (`safeFileName`: no folders or
  reserved signs; `report (2).csv` when taken), then has the extension
  remove Chrome's copy and its entry (`download.forget`). The call's answer
  says "### Downloads: report.csv (8 bytes): saved to <path>". The answer
  waits up to 15 s for a download the call started; a longer one is
  reported as still downloading, with the path it will have. A navigation
  that turned into a download answers "… is a file, not a page: the
  browser downloaded it". The person's own downloads are never touched.
- **PDFs.** Chrome's PDF viewer is another extension's page, which
  Handoff's extension may not drive: a tab showing a PDF would be lost to
  the agent. So in an agent's tab a page answered as `application/pdf`
  (HTTP's own word; the request check's `Fetch` at the response stage) is
  saved as a download instead (`Content-Disposition: attachment`), its text
  read with pdf.js (`unpdf`) into a `.txt` beside it, and the answer's
  Downloads note gives the path, the page count and the first 8000
  characters. The tab stays on the page it was on. A PDF with no text
  (scanned images) says so.

## Migration

- The separate Handoff browser window is gone: its settings
  (`<dataDir>/browser/settings.json`), its state (`state.json`), its own
  profile (`<dataDir>/browser/profile`) and the Chromium downloaded for it
  (`<dataDir>/tools/ms-playwright`) are deleted when the runtime starts.
  The extension's pairing (`extension.json`) stays. Its routes
  (`/browser/open`, `/browser/install`, `/browser/start`) and the Convex
  actions `browser.open` / `browser.install` are removed.
- Checklist steps of before that opened a link "in the Handoff browser"
  (`open_browser`) open it like any link.
- The per-agent switch (`agentRoles.browser`) is ignored and cleared by the
  `dropRoleBrowserFlag` migration (part of `migrations:runAll`). Claude in
  Chrome (`--chrome`) is not passed: it worked for Claude Code only.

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
- **Playwright MCP attaches to the Browser through the extension's relay**
  (`--cdp-endpoint ws://127.0.0.1:<port>/relay/<group>?t=…`): the relay
  emulates the CDP a browser connection would give, for that group's tabs
  only, over `chrome.debugger`. This replaced an earlier window Handoff
  launched itself with its own profile, which meant two browsers for the
  person and for agents: This
  is better than letting Playwright launch the browser:
  - It is the person's own Chrome, with their sign-ins, which they watch.
  - Chrome is never started by Handoff; listing tools opens nothing.
  - `--shared-browser-context`: the group's agents share it, each in its
    own tab.
- **The runtime proxies `/browser/mcp`.** The Playwright server listens on a
  random loopback port. Harnesses get `http://127.0.0.1:<runtime>/browser/mcp`
  with a token derived from the service secret, so another local process
  can't drive the browser. Redaction removes the token from transcripts.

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
  extension): needs a tab picker for each connection and has no tab
  groups. Handoff's own extension pairs once and keeps each thread's tabs
  in its own group.
- **`remote-debugging://chrome`** (Chrome 144+ with the chrome://inspect
  allowance): no extension, but a browser-wide debugging port any local
  program can use, and a per-connection prompt.
- **A separate Handoff window** with its own profile: what Handoff had
  before. Two browsers to explain, sign-ins to repeat, and a Chromium to
  download. Removed.

## Verified

- `packages/runtime/test/browser-extension.test.ts`: real Chrome for
  Testing with the unpacked extension. Before pairing, an agent's call is
  refused with the not-connected error (`_meta` set, Convex told) while
  `tools/list` works; Connect pairs, the check passes; the same agent tries
  again and posts on a local site signed in as the person, in a tab group
  titled after the task, never seeing the person's tab; the thread's tabs
  are reported (title, address, the acted-on tab) and one is brought to the
  front, not from another thread's key; Chrome closing makes the check fail
  with what to fix and calls refused again.
- `packages/runtime/test/browser-robust.test.ts`: the same Browser against a
  local site that misbehaves: a page that never answers, a link whose page
  never answers, a `target=_blank` link and a `window.open`, a CSV
  attachment by click and by address (copied under its own name, Chrome's
  copy removed), a PDF link and a PDF attachment (saved, read), a page
  whose script freezes (the tab closed, a fresh one given).
- `packages/runtime/test/browser.test.ts`, `browser-agents.test.ts`,
  `browser-signin.test.ts`: the declared fields, an order stopped at the
  network, asked first, approved, a screenshot; two agents' request checks;
  the sign-in hand-off; the retired window's files removed.
- `packages/backend/tests/browser-tabs.test.ts`: reports kept per thread
  (open, closed, acted on, bounded), one card per thread.
- Desktop e2e (`apps/desktop/e2e`, `E2E_EXTENSION` jobs under xvfb with
  Chrome for Testing): `browser-chat.ts`, `browser-real.ts`,
  `browser-jobs.ts`, `browser-stall.ts` and `browser-extension.ts` drive the
  built app through the extension.

## Not covered or untested

- **Cloud (non-desktop) workers have no browser.** The Connections row only
  shows in the desktop app.
- **Branded Google Chrome and Edge 137+** ignore `--load-extension`, so
  automated runs use Chrome for Testing; people load it from the extensions
  page.
- **What the network check can't see:** requests a service worker makes
  for the page, a tab opened by the page in the instant before the check
  attaches to it, WebSocket messages, and requests while Playwright itself
  has `Fetch` on for a tab (its own routes). It also trusts the agent's
  `ask_first: "none"` for a declared change.
- **Downloads and PDFs:** Chrome may ask where to save when the person set
  "Ask where to save each file"; the download then waits for them. A
  download whose address differs from the one the page announced is
  matched by its final address. A PDF shown inside a page (`<embed>`,
  `<iframe>`) is saved as a download too. Scanned PDFs have no text (no
  OCR). Frozen-page recovery and stopping a load need to tell the agent's
  tab by its address.
- **Sign-in** isn't noticed by itself: the person presses "I'm signed in".
- **Tab ids** are Chrome's: after Chrome restarts, a new tab can take an old
  closed tab's id in a thread's list (it is shown open again, with its new
  page).
- **Windows and macOS** were checked by code review and unit tests (where
  Settings opens the extensions page), not by driving a real browser there
  in this change.

## Sources

- Claude Code + Chrome: <https://code.claude.com/docs/en/chrome>
- Playwright MCP: <https://github.com/microsoft/playwright-mcp>
- Chrome DevTools MCP: <https://github.com/ChromeDevTools/chrome-devtools-mcp>
- Chrome remote-debugging auto-connect (Chrome 144+):
  <https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session>
- Chrome 136 remote debugging change:
  <https://developer.chrome.com/blog/remote-debugging-port>
