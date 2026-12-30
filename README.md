<div align="center">

![Handoff AI: hand off the work, keep the thread](apps/web/public/og-image.png)

**Download:** [macOS (Apple silicon)](https://github.com/ziyadev/handoff-ai/releases/latest/download/Handoff-macOS-arm64.dmg) · [macOS (Intel)](https://github.com/ziyadev/handoff-ai/releases/latest/download/Handoff-macOS-x64.dmg) · [Windows](https://github.com/ziyadev/handoff-ai/releases/latest/download/Handoff-Windows-x64-setup.exe) · [Linux AppImage](https://github.com/ziyadev/handoff-ai/releases/latest/download/Handoff-Linux-x64.AppImage) · [Linux .deb](https://github.com/ziyadev/handoff-ai/releases/latest/download/Handoff-Linux-x64.deb)

[All releases](https://github.com/ziyadev/handoff-ai/releases/latest) · [Development](docs/development.md) · [Design system](DESIGN.md)

</div>

---

Handoff is a board for work you give to coding agents.

You write what needs doing. An orchestrator plans it, splits it up, and hands
each piece to an agent: Claude Code, Copilot or Cursor. Each agent works
on its own branch. You get a pull request to review, and every thread shows
what it cost so far.

It runs on your computer. The desktop app bundles the database, the agent
runtime and the UI. The orchestrator thinks with your Claude or ChatGPT
subscription, so there's no API key to buy and no cloud account to set up.

![The Threads board with Backlog, Todo and In progress columns](docs/images/board.png)

## Install

Download the installer for your computer from the links above, open it and
click through.

|         | File                   | Notes                                                                                                                                                 |
| ------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS   | `.dmg`                 | macOS 11+. Unsigned for now: right-click the app, then **Open**, the first time.                                                                      |
| Windows | `-setup.exe` or `.msi` | Windows 10+. SmartScreen: **More info**, then **Run anyway**. Nothing else to install: Handoff sets up its agents' command-line tools on first start. |
| Linux   | `.AppImage` or `.deb`  | x64. Needs `git`.                                                                                                                                     |

The first launch takes about a minute while the local database sets itself up.
After that it opens in a few seconds.

Then, in the app:

1. **Create an account.** It lives on your machine, not on a server.
2. **Settings > AI subscription:** sign in with Claude Pro/Max, ChatGPT or
   GitHub Copilot. API keys work too.
3. **Settings > Repositories > Create GitHub App:** one click in your
   browser, then pick the repos.
4. Write your first thread on the home screen and press Enter.

A new release goes out on every merge to `main`, and the app updates itself: it
checks every 10 minutes, downloads the new version in the background and shows
**Update ready** at the bottom of the sidebar. Restarting waits for working
agents; an untouched app restarts into it by itself after 10 idle minutes, and
otherwise it installs when you quit. The version next to the gear shows the
status, **Check now** and **What's new**.

## What you get

**Agents as teammates.** Roles like Fixer, Tester and Researcher, each on a
harness you pick, with their own history, success rate and cost.

![The Fixer role page: current threads, recent work and stats](docs/images/teammates.png)

**Cost you can see.** Every thread shows what it spent, split by agent.
There are no budgets or caps: work never stops halfway because of cost.

![Thread cost breakdown](docs/images/cost.png)

**Signals.** Sentry errors, failed deploys and alerts come in, rules decide
what happens, and a thread opens on its own when it should.

![Incoming signals, rules and the thread they open](docs/images/signals.png)

**Your own subscription.** The orchestrator runs on the Claude or ChatGPT
plan you already pay for.

![Settings > AI subscription](docs/images/app-ai-subscription.png)

**It learns.** The orchestrator keeps notes: facts about your code,
lessons from threads that went wrong, and skills it writes for itself. Tell it
"improve yourself" or press **Improve now** on its Memory tab.

**Live everywhere.** The board, threads, costs and agent progress update in
real time, in every window.

<details>
<summary><b>More: inbox, routines, MCP, permissions</b></summary>

- **Inbox:** approvals, mentions, review requests and failures, per person.
- **Routines:** threads that start on a schedule, or a backlog thread with a
  start time.
- **Handoff MCP:** the same tools the orchestrator uses, for your own agents.
  Create a token in Settings > API tokens, then:

  ```bash
  claude mcp add --transport http handoff http://127.0.0.1:13211/mcp --header "Authorization: Bearer hnd_..."
  ```

- **Web browser (desktop app):** agents you allow open sites, read pages,
  fill in forms and take screenshots in a Chrome window you can watch, with
  any CLI. They stop and ask before sending, posting or buying. See
  [docs/browser.md](docs/browser.md).
- **Customer messages:** agents read what customers send you on Gmail,
  WhatsApp Business and Instagram and draft replies; nothing is sent until
  you approve that exact reply. See
  [docs/inbox-connectors.md](docs/inbox-connectors.md).
- **Talk to any agent:** message an agent's session while it works; it reads it when its current step ends.
- **Workspaces and roles:** invite people, decide who can hand off, merge
  and change settings.

</details>

<details>
<summary><b>How it works under the hood</b></summary>

| Piece              | What it is                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/desktop`     | Tauri app. Starts the pieces below on `127.0.0.1` and opens the window.                                                                           |
| `apps/web`         | The UI. TanStack Start, React 19, Tailwind, shadcn/ui.                                                                                            |
| `packages/backend` | Convex: data, realtime, auth, the orchestrator. Runs as a local Convex backend inside the app.                                                    |
| `packages/runtime` | Runs the agent CLIs on your machine, one sandbox folder per run. Also serves the LLM gateway that signs the orchestrator in to your subscription. |

App data lives in your OS app-data folder under `ai.handoff.desktop`.
Delete that folder to start over.

Design notes: [desktop](docs/desktop-local-design.md) ·
[threads runtime](docs/threads-runtime-design.md) ·
[Handoff MCP](docs/handoff-mcp-design.md) ·
[signals](docs/signals-design.md)

</details>

## Run from source

You need [Bun](https://bun.sh) 1.4+, Node.js 24 and Git.

```bash
git clone https://github.com/ziyadev/handoff-ai.git && cd handoff-ai
bun install
bun run dev
```

That starts Convex, the web app on http://localhost:4000 and the agent runtime.
The first run needs a couple of one-time steps (Convex login, env vars);
[docs/development.md](docs/development.md) walks through them.

<details>
<summary><b>Build the desktop app</b></summary>

Needs Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
bun run desktop:build
```

Installers land in `apps/desktop/src-tauri/target/release/bundle/`.

</details>

<details>
<summary><b>Before you push</b></summary>

```bash
bun run check && bun run typecheck
```

Code style is [Ultracite](https://www.ultracite.ai) (Biome). UI follows
[DESIGN.md](DESIGN.md). Agents working in this repo: read
[AGENTS.md](AGENTS.md) first.

</details>
