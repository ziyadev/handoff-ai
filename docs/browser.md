# Agents use a web browser

Status: built (desktop app only). Code: `packages/runtime/src/browser-spec.ts`
(what a turn gets), `packages/runtime/src/browser-guard.ts` (what the proxy
lets through), `packages/runtime/src/local/browser.ts` (the window, the
MCP server, the routes), `packages/runtime/src/local/browser-network.ts`
(the request check), `packages/runtime/src/local/browser-start-page.ts`
(the start page and the agent banner), `packages/runtime/src/local/browser-downloads.ts`
(downloads and PDF text), `packages/runtime/src/browser-notes.ts` (what the
agent is told when a page hangs, opens a tab, downloads or is a PDF),
`packages/backend/convex/browser.ts` and
`browserModel.ts` (status, prompt line, thread line), and the web UI in
`apps/web/src/components/connections/browser-section.tsx`. The person's own
browser: the extension in `apps/extension` (MV3), the bridge and relay in
`packages/runtime/src/local/browser-extension.ts`, and Settings in
`apps/web/src/components/connections/browser-extension-card.tsx`.

## Your own browser (Handoff's extension)

Agents can use the person's own Chrome, Edge or Brave, with their sign-ins,
instead of the separate Handoff browser. Handoff never reads their
passwords and never copies or reads their cookies: pages are driven the way
a person would, through the extension.

**Setup (Settings > Connections > Web browser > Your browser).**

1. **Install the Handoff extension.** Until it is in the Chrome Web Store,
   the desktop app bundles it (`resources/browser-extension`, built by
   `apps/desktop/scripts/build-resources.ts` from `apps/extension`; the
   store-ready `resources/handoff-extension.zip` comes with it). "Open
   extensions page" opens `chrome://extensions` (or `edge://`, `brave://`)
   in the person's browser and shows the folder: Developer mode, Load
   unpacked, that folder. There is nothing to pick: Handoff uses the
   browser the extension connected from, else the first installed of
   Chrome, Edge and Brave; agents use the person's browser whenever it is
   connected, else the Handoff browser. The manifest's `key` gives the unpacked copy
   a fixed id (`akedahibbieakggafecdbklnnbhfbfij`); a store listing's id
   joins `EXTENSION_IDS`.
2. **Turn it on** in the extensions list.
3. **Connect your browser.** The runtime makes a fresh pairing token
   (`<dataDir>/browser/extension.json`, owner-only) and opens the
   extension's pairing page in the person's browser with the token in the
   address's fragment (never sent to a server). The extension keeps it
   only when Handoff on this computer welcomes it; a page that opens the
   pairing page with made-up values changes nothing.
4. **The check** (`ExtensionBridge.check`): connected; opens a tab in a
   group named "Handoff check"; reads that page; and the profile keeps
   sign-ins (the check page's own cookie comes back from the browser by
   itself; nothing reads the browser's cookies). It shows "Connected ·
   working", or one line on what to fix (connect it, turn it on, a private
   window, a profile that keeps no sign-ins). The check tab closes.

**Pairing and the local connection.** The runtime listens on 127.0.0.1
only, on the first free port of 47811–47815. `/extension` takes only the
extension's `chrome-extension://<id>` origin with the paired token (any
website's origin is refused before a WebSocket opens; a wrong token is
closed). Playwright MCP reaches the person's browser at `/relay/<group>`,
which takes only local programs (a page always sends an Origin) with a
token made fresh each run. Pairing again stops the old token.

**Tab groups.** Every agent of a thread, the Home chat's or a task's lead
(Convex, `X-Handoff-Group-*` headers from `orchestratorBrowser.ts`) and its
worker sessions (`RunStartInput.browserGroup`, set by `threadRuns.ts`), uses
one tab group for that thread, titled after it: "HND-12 Post on X", or
"Handoff · <chat title>". One Playwright MCP server runs per group, and the
relay answers for that group's tabs only: an agent never sees or touches
the person's other tabs (the extension refuses any tab it didn't open for
an agent, and tabs those open). A popup or `target=_blank` tab an agent's
page opens joins its group. A group nobody used for ten minutes is folded
and its server stopped; its tabs stay for the person to look at. The relay
refuses `Storage.*` (cookies) and never closes the browser or changes its
settings.

**The same gate.** Every call still goes through the proxy: its declared
effect and Ask me first, the access level (look, act, approved), and the
refusal to type on a page that asks for a password (checked in the agent's
tab through the extension). What the person's browser doesn't have: the
request check that holds what a "look" call's page sends (it is reached
through the extension, not DevTools), the agent banner, Handoff's sign-in
detection (the person presses "I'm signed in"), and downloads to Handoff's
folder (files go to the person's Downloads).

**When it's off.** While the person's browser isn't connected (the
extension off, the browser closed), agents use the Handoff browser, and
Settings shows "Off" with the fix. The extension connects again by itself
when the browser starts or within half a minute.

## What the user gets

- **Every agent has it.** There is no per-agent switch and no setting to
  pick a browser. On the desktop app, every run gets the `browser` MCP
  server; off the desktop app, none does. Handoff's own agents in Convex
  (the lead of a Home chat, a task or a routine, and team leads) get the
  same server too (`orchestratorBrowser.ts`): each turn lists its tools from
  the runtime's `/browser/mcp` and calls them there, with the token for its
  access (Plan only looks; a person's unused yes for
  `{kind: "mcp_write", tool: "browser"}` is `approved`; else `act`). So the
  proxy's checks (the declared effect and Ask me first, the request check,
  the sign-in refusal, its own tab) are the same for every agent. One MCP
  session per agent of a thread is kept across its turns (`browserSessions`),
  so its tab stays its own. The step shows live ("Opening x.com"), and the
  thread gets "used the browser · opened x.com". An orchestrator gets no
  `browser_request_signin`: at a sign-in it asks the person with
  request_human. Convex can't read the snapshot files Playwright saves, so
  it sends `X-Handoff-Inline-Files: 1` and the proxy puts them in the
  answer.
- **Two agents at once.** A "look" call's request check covers the calling
  agent's own tab (and tabs that open during the call), never another
  agent's: one agent's look doesn't hold another's allowed change, and one
  agent's change doesn't end another's moment after. When two tabs are on
  the same page, the proxy tells them apart by a mark it sets in the
  agent's tab through Playwright (`TAB_MARK`).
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
  Chrome" or "Handoff browser") and one plain status: "Ready: agents can use
  this browser" or "Not open: opens by itself when an agent needs it".
  **Open browser** (to sign in to sites once: the profile keeps the logins)
  and **Download now** when the computer has no browser.
- **The start page** (`/browser/start`, served by the runtime): what Open
  browser shows, and the first tab when an agent opens the window, instead
  of about:blank. In plain words: agents use this window; sign in to the
  sites you want them to use, they stay signed in; you can watch them work.
  It shows whether the window is connected and what an agent did last (the
  tab title turns into "● Agent working" while one works), and **Try it**
  opens a little page in a new tab, types and clicks there, through the same
  MCP server agents use. It answers only on loopback host names (no DNS
  rebinding), and Try it needs the page's per-run nonce.
- **Each agent works in its own tab.** Playwright starts every MCP session on
  the newest tab, which can be the start page or a site the person is using,
  so before a session's first action the proxy opens a fresh tab unless the
  current one is blank or a page an agent left (idle for 15 s), so turns
  don't stack tabs. The tab an agent drives shows a small "Handoff agent at
  work · clicked “Say hi”" banner (CDP `Runtime.evaluate`, hidden from the
  accessibility tree so it never shows in snapshots, removed before the
  agent's own screenshots, gone 20 s after its last action). A screenshot
  brings the agent's tab to the front first: Chrome doesn't paint a
  background tab.
- **In the thread:** one line per site and session, for example "Marketing used
  the browser · opened instagram.com". While it works, the session's activity
  shows "Browsing instagram.com". Screenshots are saved under
  `<dataDir>/presented/browser/` and the agent links them, so they show as
  presented files.
- **Safety is in code, not the prompt.** Each turn gets a bearer token for
  its access (`look`, `act` or `approved`), and the runtime's proxy enforces
  it on every `tools/call`, whatever the CLI's own tool lists do:
  - A plan turn, or a read-only role (`look`), may only call the tools that
    look: navigate, snapshot, screenshot, tabs, console and network. The
    CLIs also get these as allow/deny lists.
  - **Ask me first, declared (schema level).** The proxy adds three fields
    to every acting tool's schema in `tools/list` (click, type, keys,
    forms, select, drag, upload, dialogs, `browser_evaluate`,
    `browser_network_request`) and strips them before Playwright sees the
    call: `effect` (required: `"look"` or `"change"`), and for a change a
    plain `summary` ("order 2 lattes") and `ask_first`, the person's Ask
    me first line it falls under or `"none"`, as Handoff's other gated
    tools declare it (`askFirstCheck`: left out, it asks). A change that
    asks is refused with the site and the summary in plain words, telling
    the agent to call request_approval ("I'm about to order 2 lattes on
    shop.example") and end its turn; the banner and start page say
    "waiting for your OK". When a person says yes on the card, Convex
    appends `PERSON_APPROVED_MARK` to the worker's next message
    (`followUpText`, only for a person's yes; stripped from every other
    text bound for a worker), and that turn gets the `approved` token. If
    request_approval answers that no approval is needed (Never ask), the
    agent does it again with `ask_first: "none"`.
  - **What the page sends (network level).** The runtime keeps one
    DevTools connection to the window (`local/browser-network.ts`) and
    intercepts the requests of the agents' own tabs, and their cross-site
    frames, with CDP `Fetch` (request stage). The person's tabs are never
    intercepted: a tab is an agent's when it opened during an agent's call
    (the tab Handoff gives each agent, a popup it clicked open), or when it
    is the only tab on the page the agent is on; when that can't be told,
    the agent is asked to open the page in a new tab. While a call that said `"look"` and commits
    something runs (a click, a key, a submit, a dialog answer, a script;
    typing into a field without submitting commits nothing), and 1.5 s
    after, a request that changes state is failed before it leaves the
    browser, and the call's answer gets a note: "Held back: … what the page
    was about to send was stopped before it left (POST
    shop.example/orders); nothing was sent", with what to do next. Failing
    the request is the safety; the note keeps the agent going when what was
    held was only the page's logging. That is
    POST, PUT, PATCH and DELETE: fetches, form submits, beacons to the same
    site, a payment call to another site, whatever the button says
    ("Continue", "Weiter") and whether a script clicked it. General rules,
    no site lists, keep browsing usable (`requestVerdict`): GET, HEAD and
    OPTIONS go (navigation, GET searches); a beacon to another site goes
    (analytics: the page can't even read its answer); a GraphQL read sent
    as POST goes (a `query` operation, or a persisted one named `…Query`,
    Relay's rule, as Instagram's pages are). Nothing is held outside an
    agent's call, nor in any tab of the person's (signing in, browsing),
    and a call declared as an allowed change isn't watched. Real sites log
    a lot by POST (Google's `/gen_204` and `/log`, Instagram's
    `/ajax/route-definition/`): those are held back with a note and the
    page keeps working; if a page breaks because a read it needed was held,
    the agent does it again with `effect: "change"`, `ask_first: "none"`.
  - `browser_run_code_unsafe` is never offered or forwarded.
  - The prompt gets one short line: the tools exist, the logins are the
    user's, and at a sign-in the agent calls `browser_request_signin` and
    never types or asks for a password.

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
   signed in". Handoff also notices by itself (every 1.5 s): the site's
   HttpOnly cookies changed, no password or code field is left, and the
   page moved on (or the password field went away), twice in a row. "Show
   the tab" brings the tab forward again.
5. **The agent goes on.** Its call answers "signed in: go on in the same
   tab", and the card closes to "Signed in to …". The sign-in stays in the
   profile for later runs. "Not now", or no sign-in within 10 minutes,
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
  over the request check's connection: Playwright can't act on a tab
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
  log, the frozen tab is closed (`Target.closeTarget` works on a hung
  renderer; only ever one of the agent's own tabs, found by its address),
  the session gets a fresh tab (`browser_tabs new`), and the agent is told
  "it froze. Handoff closed that tab and gave you a new, empty one". Without
  that, Playwright's calls on the frozen tab, and every later call of the
  session, would wait behind each other. The proxy's own calls to
  Playwright (tab lists, the PDF check) time out after 10 s.
- **Every call is bounded end to end.** Besides Playwright's deadline,
  the proxy bounds the whole call, getting the window, the server and the
  tab ready and the checks after it included (`proxyDeadlineMs`: the
  call's deadline plus 10 s), in the Handoff window and in the person's
  browser alike: past it the agent gets a tool error ("The browser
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
- **Downloads.** Playwright MCP attached over CDP leaves downloads to the
  browser (`acceptDownloads: "internal-browser-default"`), so a download
  landed in the person's Downloads folder, a navigation to a file failed
  with "Download is starting", and the agent got nothing. Now the request
  check's DevTools connection sets `Browser.setDownloadBehavior`
  (`allowAndName`, events on) for the browser it watches, the Handoff window
  or the person's own Chrome, for as long as it is connected (Chrome drops
  the setting with the connection). Each download is saved under
  `<dataDir>/presented/browser/downloads/` by its id, then:
  - **an agent's** (it started in one of its tabs or frames, or during one
    of its calls) gets its own name there (`safeFileName`: no folders or
    reserved signs; `report (2).csv` when taken), and the call's answer
    says "### Downloads: report.csv (8 bytes): saved to <path>. Read it from
    there; link that path in your reply to show it". The answer waits up to
    15 s for a download the call started; a longer one is reported as still
    downloading, with the path it will have, and its end with the agent's
    next call. A navigation that turned into a download answers "… is a
    file, not a page: the browser downloaded it". Being under `presented/`,
    a file the agent links shows in the thread like its screenshots, and
    Playwright's 1 GB cap on its output folder (`--output-max-size`) covers
    downloads too.
  - **the person's** (their own tab in the Handoff window) is moved on to
    their Downloads folder (`~/Downloads`), where Chrome would have put it,
    and no agent hears of it.
- **PDFs.** Chrome shows a PDF in its viewer, which has nothing for a
  snapshot, so an agent saw an empty page. After each call whose page
  changed, the proxy asks the tab for `document.contentType`; on
  `application/pdf` it fetches the PDF again inside the tab (the page's own
  cookies; Playwright MCP's `browser_evaluate`, up to 30 MB), keeps it with
  the downloads, and reads its text with pdf.js (`unpdf`, lazily loaded;
  neither Playwright nor Pi reads PDFs). The answer gets "### PDF: … PDF,
  3 pages. All of its text is in <path>.txt" and the first 8000 characters.
  A PDF that downloads (an attachment) gets the same text in its Downloads
  note. A PDF with no text (scanned images) says so, and the agent can take
  a screenshot. PDFs read are remembered by address (50).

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
    from 19222) with the window's DevTools id (from `/json/version`). The
    window counts as open only when that port answers with that id, so
    another program on the port is never driven, and a window still open
    after a runtime restart is reused rather than started twice. Chrome
    writes `DevToolsActivePort` only for an ephemeral port, never for this
    fixed one, so it can't identify the window. A Chrome that hands its
    window to one already open on the profile without the debugging port
    (exit 0, no port) fails with "Close every Handoff browser window, then
    open it again" instead of a minute's wait.
  - A window opened right after one closed waits (up to 20 s) for the old
    Chrome to finish exiting: started while it still holds the profile, the
    new one hands its window to the dying one and never opens its port.
  - The MCP server reconnects after the user closes and reopens the window
    (e2e `browser-real.ts`).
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

## Verified

- `apps/desktop/e2e/browser-real.ts` (CI: the `scripts` job) drives the
  built host with a scripted model and the stand-in `claude` making real MCP
  calls: Settings → Open browser opens the start page in the Handoff window,
  the agent navigates, types and clicks in its own tab of that same window
  (checked over CDP, with the banner and the start page's "agent working"),
  the shop page's "Continue" (it really POSTs an order) is stopped at the
  network when the agent said it only looks and asked first when it said it
  changes something, with no order reaching the shop, while its GET search
  and a plain link go through and a tab the person drives keeps posting
  (none held) during that click; Try it works, and a cookie survives closing
  and reopening the window. With `E2E_REAL_SITES=1` it also opens Instagram's
  sign-in page and types in it, searches Google and opens BBC News; each
  shows in the thread with its screenshot. Google answered with its "unusual
  traffic" CAPTCHA from a data-centre address; Instagram and BBC loaded.
- `packages/runtime/test/browser-robust.test.ts` drives the real Playwright
  MCP server and Chrome through the runtime's proxy against a local HTTP
  site that misbehaves: a page that never answers (a plain answer within
  the bounded wait, the tab back on the page before), a link whose page
  never answers (the click went through, not an error), a `target=_blank`
  link and a `window.open` (named with their index, switched to and read),
  a CSV attachment by click and by address (saved in Handoff's folder under
  its own name, `report (2).csv` the second time, no temporary files left),
  a PDF link (its text in the answer and in a `.txt`), a PDF attachment
  (downloaded and read), a page whose script freezes (the click and the
  next call answer in bounded time, the frozen tab is closed, the agent
  goes on in a fresh one), and a download in a tab of the person's (moved to
  their Downloads folder, nothing told to the agent).
- `packages/runtime/test/browser*.test.ts`: the real Playwright MCP + Chrome
  path (the declared fields in `tools/list`, type, click, an order stopped
  at the network, asked first, approved), and with a stand-in DevTools
  endpoint: which window is ours, reuse after a restart, the start page URL
  (`&` and `#` kept), a Chrome that hands off, the proxy's refusals.

## Not covered or untested

- **Sign-in detection** needs an HttpOnly cookie to change. A site that
  keeps its session only in localStorage, or signs in inside a popup or a
  cross-site iframe, isn't noticed: the person presses "I'm signed in".
  A CAPTCHA with no code field doesn't add the note, and passing one
  rarely changes an HttpOnly cookie and moves the page, so the person
  presses "I'm signed in". One request at a time per agent session.

- **Cloud (non-desktop) workers have no browser.** The Connections row only
  shows in the desktop app.
- **The user's own Chrome** was tested with a stand-in `DevToolsActivePort`
  and port, not a real Chrome 144+ with the chrome://inspect allowance.
  Chrome may still ask the user to allow the first connection. There is no
  start page, banner or tab of its own there (no DevTools port Handoff
  knows), but the proxy's checks apply.
- **Windows** was checked by code review and unit tests (Chrome/Edge lookup,
  the profile folder, `DevToolsActivePort` line endings, reuse of an open
  window), not by driving a real Windows Chrome in this change.
- **What the network check can't see:** requests a service worker makes
  for the page, a tab opened by the page in the instant before the check
  attaches to it, and WebSocket messages (a chat sent over a socket). It
  also trusts the agent's `ask_first: "none"` for a declared change, as
  every Handoff gate does. A tab the person opens during an agent's call
  counts as the agent's (it is checked only while that agent's "look"
  calls run).
- **The user's own Chrome:** the check connects through its
  `DevToolsActivePort`; when it can't, acting calls that said "look" are
  refused ("the browser's safety check isn't ready"). Downloads then stay
  with Chrome (the agent is told it couldn't get the file), and a load that
  never ends isn't stopped (the agent still gets the plain answer).
- **Downloads and PDFs:** a download in a tab of the person's that starts
  while an agent's call runs counts as the agent's (as a tab opened then
  does). While Handoff is connected to the person's own Chrome, their own
  downloads there go to `~/Downloads` even when Chrome is set to another
  folder. A PDF in a tab is fetched again to read it, so a PDF that only a
  POST, or a one-time link, gives can't be read (the note says so); a PDF
  inside a page (an `<embed>` or `<iframe>`) isn't looked for. Scanned
  PDFs have no text (no OCR). Frozen-page recovery and stopping a load need
  to tell the agent's tab by its address: with two of its tabs on the same
  address, the agent only gets the plain answer.

## Sources

- Claude Code + Chrome: <https://code.claude.com/docs/en/chrome>
- Playwright MCP: <https://github.com/microsoft/playwright-mcp>
- Chrome DevTools MCP: <https://github.com/ChromeDevTools/chrome-devtools-mcp>
- Chrome remote-debugging auto-connect (Chrome 144+):
  <https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session>
- Chrome 136 remote debugging change:
  <https://developer.chrome.com/blog/remote-debugging-port>
