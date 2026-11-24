# What Handoff takes from Multica

Status: proposal, not started. Sources: Multica source and live app, Handoff at `58d8c22`.

## Thesis

Multica is a Linear clone whose assignees happen to be agents; its strength is that work and workers are both _browsable_: a board shows where every issue stands, and every agent has a page showing what it is doing and how well it does it. Handoff already has the harder half (an orchestrator that plans, delegates, remembers, budgets and survives suspension), but that work is only visible one thread at a time. So we take Multica's **visibility** (board, per-agent pages, run and cost accounting) and two small **intake** ideas (scheduled threads, timed wake-ups), and we skip its **process configuration** (workflows, squads, custom fields, wake-up builders), because in Handoff the orchestrator is the process. No new work entity: a thread is the issue.

## Decisions

**1. A thread is the issue. The board is a second view of `/threads`.**
Threads already have a key (`HND-n`), a status set that matches Multica's categories, a lead, cost, a plan and a timeline. A parallel `issues` table would force a sync between "the ticket" and "the conversation that does the ticket", which is exactly the seam Handoff removes. Sub-issues are covered by `threadTodos` (the plan); deliverables by `threadLinks` (PRs).

**2. Both orchestrators and agent roles are teammates, with one shared page layout.**
Orchestrators are the persistent teammates (identity, charter, memory, monthly budget); roles are what users actually watch working ("Fixer is on HND-42"). Hiding either loses half the picture. Same three blocks on both: **Now**, **Recent work**, **Stats**.

- Orchestrator: Now = `threadAgents` via `by_orchestratorId_and_kind` (kind `orchestrator`) whose thread is `progress`/`review`, plus `agentLive` for the phase label. Recent = same index, closed threads. Spend = `orchestratorSpend`.
- Role: Now = `sessions` in `starting/running/waiting/paused/suspended`; Recent = ended sessions with `endReason`, `error`, duration (`endedAt - startedAt`), `costUsd`, PR link. Needs a new index `sessions.by_roleId_and_startedAt` (none exists by role today).
- Stats (7/30-day runs, success rate, average duration, cost, sparkline) come from a new rollup table, not scans (see 1.3).

**3. Board columns are the existing statuses; add priority now, everything else later.**
Columns: Backlog · Todo · In progress · In review · Done, plus Failed as a collapsed column (`w-11`, DESIGN.md 5.7) that expands when non-empty. Cancelled is filter-only. `attention: needs-you` is a small amber chip on the card, not a column and not a banner. Agent-driven transitions stay as they are (`set_status`, `threadOps`, merge); a drag calls the existing `threads.setStatus`, which already wakes the orchestrator with "X moved the thread to Y" — that is Handoff's equivalent of Multica's per-column hand-off, with zero configuration.

- **Priority: now.** A board without it has no meaningful order within a column, and signals already carry severity to map from.
- **Labels: skip for now.** Source, repository and lead already facet the list.
- **Human assignee: later.** The lead orchestrator is the assignee; `humanUserIds` powers My threads.
- **Projects: later** (Phase 4). Repository is the grouping today.

**4. Order of the rest.** Cost/usage and run accounting (Phase 2) → routines and timed wake-ups (Phase 3) → skills and projects (Phase 4). Workflows, squads and the wake-up builder are skipped.

## Roadmap

### Phase 1 — Board and teammate pages

**1.1 Board view of threads — M**

- _Sees:_ a List | Board switch on `/threads` (DESIGN.md 5.4), remembered per user. Cards follow DESIGN.md 5.7: harness pill, title, plan progress ("3/5" + 4px bar), then key, pulsing `st-progress` dot while an agent is live, priority glyph, cost, lead avatar. Existing search and source/repo filters apply; add a lead filter. `J/K` moves focus, `Enter` opens.
- _Why:_ the user's explicit ask; the list hides flow, the board shows where work is stuck.
- _How:_ new `apps/web/src/components/threads/board-view.tsx`, `board-column.tsx`, `thread-card.tsx`; `threads-view.tsx` hosts the switch. Backend: `threads.board` query reading each status through `by_organizationId_and_status_and_updatedAt` (about 50 per column, Done limited to the last 14 days with "Show more") — `threads.list` caps at 100 by recency and would starve columns. Denormalise `planDone`/`planTotal` onto `threads` (written in `threadTodos.ts`) so cards don't fan out. Drag needs a library (none installed): `@dnd-kit/core`. Every card also gets a "Move to" menu so the board works from the keyboard.
- _Guards:_ dragging to Done/Cancelled with live sessions asks for confirmation; verify `moveThreadStatus` stops sessions, not only settles todos.
- _Depends on:_ 1.2 for the priority glyph (can ship without it).

**1.2 Priority and a real backlog — S**

- _Sees:_ priority (urgent/high/medium/low/none) on composer, thread header, list and card; columns sort by priority, then recency. "Add to backlog" in the composer parks a thread without starting it; dragging it to Todo starts it.
- _How:_ `threads.priority` (optional) in `threadModel.ts`; `threads.setPriority`; orchestrator tool `set_priority`; signal rules map severity to priority (`signalMatch.ts`/`threadDispatch.ts`). Backlog: creation must not wake the orchestrator when status is `backlog`; leaving backlog wakes it. Check `createManualThread` and the wake path.

**1.3 Teammate pages — M/L**

- _Sees:_ `/orchestrators/$id` opens on a new **Activity** tab (Now · Recent work · Stats side panel), with today's configuration moved to a **Settings** tab. New `/agents/$roleSlug` with the same layout; role cards on `/agents` link to it and the edit sheet stays. Header button "Hand off work" opens the composer preset to that orchestrator (or, for a role, a brief asking the lead to use it). Now rows: key, title, state, started-ago, Open. Recent rows: outcome, failure reason, duration, cost, "N this week".
- _Why:_ the "Linear for each agent" idea; it answers "is this teammate earning its keep?" which nothing in Handoff answers today.
- _How:_ new `convex/teamActivity.ts` with `forOrchestrator` and `forRole` queries; index `sessions.by_roleId_and_startedAt`. New table `agentDailyStats` (`organizationId`, `subject: {kind: orchestrator|role, id}`, `day`, `runs`, `succeeded`, `failed`, `durationMs`, `costUsd`, tokens), incremented when a session ends (`sessions.ts` end path) and when a turn is recorded (`orchestratorStats.record`). Backfill by migration from existing sessions. Components in `apps/web/src/components/team/` (`now-list.tsx`, `recent-work.tsx`, `stats-panel.tsx`), shared by both routes.
- _Note:_ DESIGN.md has no recipe for this page; compose from 5.6 panels, 5.8 mini rows and 5.16 properties, and ask the owner to add a section.

**1.4 Live counts in navigation — S**

- _Sees:_ "Working now" count with the pulse dot (DESIGN.md 8.3 "Active runs") linking to the board filtered to live threads; `/orchestrators` and `/agents` cards show Working/Idle and the current thread key.
- _How:_ reuse `threads.liveForWorkspace`; edits in `nav-items.ts`, `app-sidebar.tsx`, `orchestrator-cards.tsx`, `role-card.tsx`. No per-agent list in the sidebar: DESIGN.md 8.3 rules it out, and Home already has live cards.

### Phase 2 — Cost, runs and usage

**2.1 Runs panel on the thread — M**

- _Sees:_ in the thread's side panel: totals (Spent of budget, Tokens, Agent time), then one row per agent with a cost bar, state and a link to its session; active runs pinned on top.
- _Why:_ standing ask for cost and token usage per thread; the header already shows live cost, this explains it.
- _How:_ `threadAgents.costUsd`, `sessions`, `orchestratorTurnStats`. Turn stats keep only the last 20 per thread, so add running totals on the thread (`usage: {inputTokens, cachedInputTokens, outputTokens}`) updated in `orchestratorStats.record`. Worker tokens: confirm what the harness callback reports; if only cost, show cost and time for workers and say so.

**2.2 Usage page — M**

- _Sees:_ `/usage` (under More → Analytics per DESIGN.md 8.3): cost, runs and failure rate by orchestrator, role, model and repository over 7/30 days; a Failures tab listing failed sessions with reason.
- _How:_ reads `agentDailyStats` (add `modelId`/`repositoryId` dimensions) and `orchestratorSpend`. Needs a chart approach (none installed); follow the dataviz rules in DESIGN.md or keep to bars and sparklines in plain SVG.
- _Depends on:_ 1.3.

**2.3 Merged on GitHub closes the thread — S**

- _Sees:_ when every PR linked to a thread is merged on GitHub, it moves to Done on its own; a PR mentioning `HND-n` is auto-linked.
- _Why:_ review lives on GitHub, so GitHub must be able to finish the loop. Today `orchestratorMerge.ts` covers merges Handoff performs.
- _How:_ GitHub webhook handler → patch `threadLinks` state → if all merged, `setThreadStatus(done)`; key parsing in `threadLinkParse.ts`.

**2.4 Quick actions — S**

- _Sees:_ two or three buttons above the thread composer ("Review the PR", "Write tests", "Fix CI") that send a preset instruction naming a role.
- _How:_ optional `quickAction: {label, prompt}` on `agentRoles`; the button calls `threads.sendMessage`. No new runtime.

### Phase 3 — Work that starts itself

**3.1 Routines (scheduled threads) — M/L** — built; design and contract in `docs/plans/routines.md` (plus scheduled start for backlog threads).

- _Sees:_ `/routines`: table of Name, Schedule, Lead, Repository, Last run, Next run, Status; a sheet with brief, lead, repository, schedule, budget; templates (dependency audit, weekly report, stale PR reminder, docs check). Each run opens a thread tagged with the routine.
- _Why:_ the largest intake gap; signals cover events, nothing covers time.
- _How:_ table `routines`; a self-rescheduling internal mutation via `ctx.scheduler.runAt` (not static `crons.ts`); creates threads through `createManualThread` with a new source kind `routine`; respects orchestrator budgets. Skip Multica's webhook trigger (signals do that) and "run only" mode (a thread is the record).

**3.2 Timed wake-ups — S/M**

- _Sees:_ a chip on the thread: "Handoff will check back tomorrow 09:00 — Cancel". The orchestrator sets it ("deploy is rolling out, I'll verify in an hour"); a person can ask for one in chat.
- _Why:_ event wakes already exist (`orchestratorEvents`: CI, reports, status, messages). Time is the one missing condition, and it is what makes long-lived threads work.
- _How:_ tool `wake_me_at` in `orchestratorTools.ts` → scheduler → `wakeOrchestrator` with kind `timer`; pending wake stored on the thread; cancel mutation.

### Phase 4 — Later, if demand shows

- **Skills library — M/L.** Workspace-level SKILL.md bundles mounted into worker containers, toggled per role. Harnesses already read skills committed to the repo, so this only matters across repos.
- **Projects — M.** Named group of threads with a description fed to the orchestrator; board swimlanes by project. Wait until workspaces span several efforts per repo.
- **Human owner and saved views — S each.**

## Skip

- **Separate issue entity, custom statuses, custom properties, Gantt/table views.** Tracker parity is not the product; each one adds upkeep and none helps an agent finish work.
- **Workflows (per-column "hand to" configuration).** The orchestrator decides hand-offs from its charter and plan; a second routing system would fight it. Dragging already informs it.
- **Squads.** Lead plus specialists is the same idea with a real runtime instead of an @mention protocol.
- **Wake-up condition builder.** Events already wake the orchestrator; only time is added (3.2).
- **Labels.** Until someone asks for them twice.
- **"Ask" chat dock on every page.** Home composer and command palette cover it.
- **Bring-your-own daemon and local worktrees.** Cloud containers with suspend/resume are a deliberate choice.
- **Animated demo empty states.** Polish, not leverage.
- **In-app diff or transcript-as-review, attention banner.** Standing decisions.

## Open questions

Resolved (owner, Phase 1 backend):

1. **Board as default?** Yes: Board becomes the default view of `/threads`; List stays one switch away. Threads are the issues; the board is a second view of them.
2. **Roles as teammates?** Yes: orchestrators and agent roles both get a teammate page (Now, Recent work, Stats). Backend: `convex/teamActivity.ts` reads indexed, capped ranges (`threadAgents.by_orchestratorId_and_kind[_and_status]`, `sessions.by_roleId_and_state_and_startedAt`, `sessions.by_roleId_and_endedAt`) instead of the `agentDailyStats` rollup; stats report `truncated` past 500 rows per 30 days, which is the signal to add the rollup.
3. **Who sets priority?** People only (`threads.setPriority`, the composer). A thread opened from a signal starts at its severity's priority (critical→urgent, high→high, medium→medium, low/info→low). The orchestrator gets no `set_priority` tool, and the Handoff tool registry excludes `threads:setPriority`. Scale: urgent / high / medium / low / none (Linear's).
4. **Backlog semantics.** A parking lot, and parking pauses: creating a thread in backlog or moving one there doesn't wake the orchestrator; moving it out does (as a new thread if it never ran). Moving a thread into Backlog (a person's `threads.setStatus` or the orchestrator's `set_status backlog`) pauses its work through `threadOps.haltThreadWork` (`pause` mode, shared with closing's `stop`): every live agent-driven worker session is suspended with the existing suspend mechanism (`suspendReason: "parked"`, workspace and conversation saved, `paused @x's session` in the timeline); one that hadn't reached the runtime is stopped instead ("it hadn't started yet, so it couldn't be paused"); sessions a person drives or has open in Claude Code, and sessions a person already paused, are left alone. A person's move drops queued orchestrator wakes; every orchestrator not mid-turn is settled, and a turn already running can't delegate, message a worker, hand off or move the thread out of Backlog. While parked no orchestrator turn starts: worker reports, a person's message (decision: recorded and queued, not woken; `sendMessage` returns `wokeOrchestrator: false`), CI and approvals queue as orchestrator events. Leaving Backlog wakes the lead with a status wake naming the paused workers (mid-turn ones marked) so it resumes them with `message_worker` (or by delegating to the role again: a parked session takes the follow-up), and starts every other queue that collected events. A parked snapshot is kept SESSION_SNAPSHOT_DAYS (30); later the resume clones the branch instead.

Still open:

5. ~~Routines: a new thread per run (clean history, more threads) or one standing thread per routine that each run appends to?~~ Resolved: a new thread per run (source `routine`, linked back to the routine; the routine page lists its runs). See `docs/plans/routines.md`.
6. ~~Should a person closing a thread stop its sessions?~~ Resolved: yes. Closing (done / failed / cancelled), by a person or the orchestrator, stops every agent-driven worker session (suspended ones too), drops queued orchestrator wakes and settles the agents; a turn already running can't delegate again. Sessions a person drives are left to them. Moving to Backlog pauses them instead (see 4: park is pause, close is stop).
