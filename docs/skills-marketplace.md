# Skills marketplace

Agent Skills (a folder with a `SKILL.md` plus optional scripts and references)
from the public [skills.sh](https://skills.sh) directory, plus skills written
in the workspace (`custom/<team>/<name>`, by people or by agents with their
file tools; see "Agent files" below).

## Catalog source (verified)

skills.sh has no unauthenticated listing API. What it does expose, and what
its own `npx skills` CLI uses:

- `GET /api/search?q=<2+ chars>&limit=<n>` →
  `{ skills: [{ id: "<owner>/<repo>/<slug>", source, skillId, name, installs }] }`
  (no descriptions).
- `GET /api/download/<owner>/<repo>/<slug>` →
  `{ files: [{ path, contents }], hash }`, the whole skill folder.

The documented `/api/v1/*` endpoints (leaderboard, curated, audits) need a
Vercel OIDC token, so the app doesn't use them. There is no public "popular"
list: a category is a few merged searches sorted by installs
(`SKILL_CATEGORIES` in `packages/backend/convex/skillModel.ts`).

`HANDOFF_SKILLS_URL` overrides the base URL (the desktop e2e test points it at
`apps/desktop/e2e/fake-skills.ts`).

## Backend (`packages/backend/convex/skills.ts`)

- `search` / `browse` actions proxy skills.sh, cached 10 minutes in
  `skillCatalogCache`. Offline is a `ConvexError` with code `offline`.
- `describe` fills in card descriptions (search has none): each visible
  skill's SKILL.md front matter via `/api/download`, 6 at a time, cached a day
  in `skillDescriptionCache` (shared by all workspaces).
- `preview` returns SKILL.md and the file list (the stored copy first).
- `setTargets` (needs `agent:manage`) sets exactly which roles and
  orchestrators have a skill. The first install downloads the folder once per
  workspace: metadata in `skillPackages`, file contents in `skillFiles`, one
  `skillInstalls` row per role/orchestrator. The last removal deletes the
  package. Limits: 20 skills per agent, 200 per workspace, 900 KB per skill.
- `uninstall` removes one install. Archiving a role/orchestrator and deleting a
  workspace clean up (`skillTables.ts`).

## Runtime

Each worker turn, `/run/start` carries the role's skills
(`threadRuns.loadTarget`), and the runtime (`packages/runtime/src/skills.ts`)
writes them into the agent's home before the CLI starts:

- Claude Code: `~/.claude/skills/<name>/`.
- Codex, Copilot and others: `~/.agents/skills/<name>/` (the directory the
  `skills` CLI uses for them).

A `.handoff-skills.json` manifest lets the next turn remove skills that were
taken off the role without touching skills the agent made itself. The prompt
also gets a line naming the skills and the folder, for CLIs that don't load
skills on their own.

The orchestrator gets an index of its skills in its prompt and loads one with
the `skill_use` tool.

## Web

`/skills` (sidebar "Skills", `G` then `K`): **Yours** (the workspace's skills
and how many agents use each) and **Discover** (skills.sh by job category or
search), a detail drawer with SKILL.md and "Add to…", and **New skill** (write
one, or ask a finished task's lead to draft it). `?for=role:<id>` (or
`orchestrator:<id>`) shows "Adding to <agent>" and a one-click Add on every
card. `<SkillPicker roleId|orchestratorId>` (components/skills/skill-picker.tsx)
adds a skill to one agent in place.

## Agent files (`packages/backend/convex/agentFiles.ts`)

Every orchestrator and agent role has its own files, stored in Handoff (never
in a project folder): `AGENT.md` (its charter or instructions), `USER.md`
(what it knows about the people), `MEMORY.md` (what it learned) and
`skills/<name>/SKILL.md`. They are loaded into every turn's prompt (workers:
the harness prompt; skills are listed, their bodies read on demand).
Orchestrators change their own and their team's files with
`read_agent_file`, `write_agent_file`, `edit_agent_file`, `delete_agent_file`,
`find_skills` and `install_skill`; workers have the same tools for their own
files. Guardrails (permission, Ask me first, approvals, tool grants) are not
files and stay out of reach. Every change is in `agentFileChanges` with
before/after and Undo; a thread gets one "updated AGENT.md · added skill …"
line per turn. People see them in `<BrainFiles>`, `<ChangesFeed>` and
`<TeachAction>` (apps/web/src/components/brain). Old memory facts and
lessons move into MEMORY.md with `migrations:runAll` (cloud) or
`migrations:memoryToFilesNow`, which the desktop host runs on every start.
With files, the prompt tells agents to learn into them, not `memory_save`.

## What agents remember (`packages/backend/convex/agentMemories.ts`)

Short facts and preferences ("Invoices go in /Accounting", "The gym closes
at 10pm") are records in `agentMemories`, not lines in a file: text (max 300
characters), scope (`agent`: one agent role's own; `team`: shared by every
agent of a team and its lead), the thread and worker run it was learned in,
and created/updated dates. Agents keep them with the `remember` tool (with
`shared` for the team, `replaces` to correct one) and `forget`; orchestrator
turns get them in `agentFileTools.ts`, workers on the Handoff MCP server. An
agent's change posts a "Remembered: …" line in its thread with Undo; every
change, people's too, is in `agentFileChanges` (path `Memory`) and undone by
`agentFiles.undo`. Each run's prompt carries the agent's own entries, then
its team's, within `MEMORY_PROMPT_MAX` characters (`buildMemoryBlock` in
`agentMemoryModel.ts`); at most `AGENT_MEMORY_CAP` / `TEAM_MEMORY_CAP` live
entries each. People see, add, edit and delete them in the Memory section of
an agent's page and a team's page (`components/brain/memory-section.tsx`).
