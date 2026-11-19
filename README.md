# Handoff AI

Handoff AI is a Linear-like workspace for handing work off to AI agents. Each thread is a unit of work you can hand to an agent running in one of several harnesses (Claude Code, Codex, Cursor, and others), track while it runs, and review when it comes back. The project is in early development: right now it is a foundation (app shell, design system, backend wiring) and the product features don't exist yet.

## Stack

- **Runtime / package manager:** [Bun](https://bun.sh) workspaces with a dependency catalog
- **Web:** [TanStack Start](https://tanstack.com/start) (React 19, Vite, Nitro `bun` preset), TanStack Router + Query
- **UI:** Tailwind CSS v4, [shadcn/ui](https://ui.shadcn.com), lucide-react, Geist variable fonts; design tokens from [`DESIGN.md`](./DESIGN.md)
- **Backend:** [Convex](https://convex.dev), used from the web app through `@convex-dev/react-query`
- **Quality:** [Ultracite](https://ultracite.ai) (Biome) for lint and format, TypeScript
- **Dev environment:** [Devbox](https://www.jetify.com/devbox) (Nix), optional direnv

## Structure

```
apps/
  web/                 @handoff/web: TanStack Start app (routes, shadcn components, Convex client)
packages/
  backend/             @handoff/backend: Convex functions
    convex/            schema.ts, threads.ts, _generated/ (committed)
DESIGN.md              design system: tokens, layout, component recipes
devbox.json            reproducible toolchain (bun, node, git, gh, jq)
.mcp.json              project MCP servers (shadcn, convex)
```

The web app imports the backend's generated API directly: `import { api } from "@handoff/backend/convex/_generated/api"`.

## Prerequisites

Either use Devbox (recommended, see below) or install these yourself:

- Bun 1.4+
- Node.js 24 (the Convex CLI and MCP servers run through `npx`)
- Git

You don't need a Convex account to get started.

## Devbox

Devbox gives everyone the same toolchain from `devbox.json`.

**Install Devbox**

- NixOS: `nix-env -iA nixos.devbox`, or add `pkgs.devbox` to `environment.systemPackages`.
- macOS / Linux: `curl -fsSL https://get.jetify.com/devbox | bash`
- Windows: use WSL2 and follow the Linux instructions inside your WSL distro.

**Use it**

```sh
devbox shell          # enter the environment (runs `bun install` on first entry)
devbox run setup      # bun install
devbox run dev        # web + backend
devbox run dev:backend
devbox run build
devbox run check      # lint/format check (Ultracite)
devbox run fix        # auto-fix
```

**direnv (optional):** with [direnv](https://direnv.net) installed, run `direnv allow` once in the repo and the Devbox environment loads automatically when you `cd` in.

## Getting started (no Convex account)

Convex can run a **local deployment** on your machine without an account.

```sh
bun install

# 1. Start the backend. With no deployment configured, the Convex CLI provisions
#    a local one (non-interactive shells/agents: CONVEX_AGENT_MODE=anonymous).
#    It writes packages/backend/.env.local (CONVEX_URL=http://127.0.0.1:3210).
bun run dev:backend

# 2. Point the web app at it.
cp apps/web/.env.example apps/web/.env.local
#    then set VITE_CONVEX_URL to the CONVEX_URL from packages/backend/.env.local

# 3. Start the web app on http://localhost:3000
bun run dev:web
```

`bun run dev` starts both at once. Without `VITE_CONVEX_URL` the app still renders and shows a "Backend not configured" notice.

Local deployment data lives in `packages/backend/.convex/` (gitignored), and `.env.local` files are gitignored. `packages/backend/convex/_generated/` **is committed**, as Convex recommends.

### Linking a Convex account later

```sh
bunx convex login
bun run --filter @handoff/backend setup   # convex dev --until-success: pick/create a cloud project
```

Then update `VITE_CONVEX_URL` in `apps/web/.env.local` to the new deployment URL. To switch back and forth, use `bunx convex deployment select local` or `bunx convex deployment select dev` from `packages/backend`.

## Scripts

Run these from the repo root.

| Script                                    | What it does                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| `bun run dev`                             | Run every workspace's `dev` (web on :3000 and the Convex backend)                  |
| `bun run dev:web`                         | Web app only (`vite dev --port 3000`)                                              |
| `bun run dev:backend`                     | Convex only (`convex dev`: pushes functions, regenerates `_generated`)             |
| `bun run build`                           | Production build (web: `.output/`, run with `bun run --filter @handoff/web start`) |
| `bun run typecheck`                       | `tsc --noEmit` in every workspace                                                  |
| `bun run check`                           | Ultracite (Biome) lint and format check                                            |
| `bun run fix`                             | Ultracite auto-fix                                                                 |
| `bun run --filter @handoff/backend setup` | `convex dev --until-success` (first-time / account linking)                        |

## Agent tooling

This repo is set up for coding agents (Claude Code, Cursor, Codex, and others).

- **`AGENTS.md` / `CLAUDE.md`:** repo conventions (Ultracite rules, TanStack Intent skill loading, repo map). `CLAUDE.md` imports `AGENTS.md`.
- **Convex AI files:** `packages/backend/AGENTS.md`, `packages/backend/CLAUDE.md`, `packages/backend/convex/_generated/ai/guidelines.md`, and Convex skills in `packages/backend/.agents/skills/` and `packages/backend/.claude/skills/`. Refresh them with `bunx convex ai-files update` from `packages/backend`.
- **Skills:** shadcn and Ultracite skills in `.agents/skills/` and `.claude/skills/`, pinned by `skills-lock.json`.
- **TanStack Intent:** version-matched TanStack skills shipped inside `node_modules`. Run `bunx --no-install --package @tanstack/intent intent list`, then `intent load <package>#<skill>`.
- **MCP servers (`.mcp.json`):** `shadcn` (component registry) and `convex` (`convex mcp start --project-dir packages/backend`: tables, data, function specs, logs).
- **Ultracite:** a Claude Code hook runs `ultracite fix` after edits; run `bun run check` before committing.
- **`DESIGN.md`:** the design system source of truth. UI work follows its tokens and recipes (dense 13.5px type, warm neutrals, a single indigo accent, separate light and dark tables).
