# Threads, orchestrator runtime and harness runs

Status: design contract for the first working version. It makes the thread
mockups real, end to end: signal -> thread -> orchestrator (LLM) -> worker
harness run in a container -> PR/CI -> back to the orchestrator -> humans.

## Vocabulary

- **Thread**: one unit of work in a workspace (`HND-<n>`). Owns a timeline of
  activities, links, and agents (participants).
- **Orchestrator**: an LLM agent that runs inside Handoff (Convex), never in a
  harness. Model served by OpenRouter (default `z-ai/glm-5.3`; Anthropic
  models selectable). It talks in the thread and acts through **tools**.
- **Worker**: an agent role (`agentRoles`) instantiated in a thread. It runs a
  coding **harness** (Claude Code / Copilot / Cursor CLI) in its own container.
- **Session**: one worker's harness run (container + CLI conversation). People
  can **message** a session from its view like another participant: while it
  works the message is queued and goes in when its turn ends (never mid-turn).

## Runtime choice

`@convex-dev/agent` (AI SDK v6) + OpenRouter provider, inside Convex actions.
The orchestrator is event driven. It never sits paused mid-graph. Each event
(signal, worker finished, CI result, human message, approval) inserts a
wake-up and schedules one orchestrator **turn**: load agent thread history,
add the event as a user message, `generateText` with tools, stop on the
`wait` tool or a step cap. State lives in the agent component's message
tables, so a thread can sleep for days. LangGraph would need a custom
checkpointer and node-based Node runtime for no gain here.

Turns are serialized per thread (`threads.orchestrator.running` flag +
pending-wake queue). One turn at a time; events that arrive mid-turn are
coalesced into the next turn.

Env: `OPENROUTER_API_KEY` (Convex). Missing key = the orchestrator posts one
event "Orchestrator is not configured (OPENROUTER_API_KEY)" and stops.

## Talking like humans

Everything in a thread is read by people. Hard rules, enforced in prompts and
code:

- Orchestrator `post_message`: <= 280 chars, 1-3 short sentences, no
  headings, no bullet lists, no "Summary:". Longer text is rejected by the
  tool with an error telling the model to shorten it.
- Worker results are not pasted into the thread. The worker's harness is told
  to end with a 1-2 sentence plain-language note; the runtime takes the last
  assistant text, and the backend stores the full text in the session
  transcript and posts an `update` activity with a <= 200 char summary and
  a few facts (branch, files changed, tests).
- Long detail lives in the session transcript (Open session).

## Data model (Convex, `packages/backend/convex/threadModel.ts`)

All rows carry `organizationId`. Times are ms timestamps; the UI formats them.

```
threads
  organizationId, number (per-workspace sequence; key = `HND-${number}`)
  title, status: backlog|todo|progress|review|done|failed|cancelled
  attention: none|needs-you          // drives list "needs-you"
  source: { kind: signal source kind | "manual", signalId?, issueKey?, label, url? }
  repositoryId?: Id<"repositories">, repoFullName?
  leadOrchestratorId: Id<"orchestrators">
  budgetLimitUsd, costUsd
  agentThreadId?: string              // @convex-dev/agent thread
  orchestrator: { running: boolean, pendingWakes: number, lastTurnAt?,
                  turnStartedAt?, turnSeq? }
  lastUpdate?: { authorKey, text, at }
  createdBy?: userId, createdAt, updatedAt
  indexes: by_organizationId_and_updatedAt, by_organizationId_and_number,
           by_organizationId_and_status_and_updatedAt
threadCounters  { organizationId, next }

threadAgents   (participants that are agents; humans come from members)
  threadId, organizationId, key (handle, unique in thread: "handoff", "investigator", "fixer-2")
  kind: orchestrator|worker
  orchestratorId, roleId?, harnessId?, modelId
  name, roleLabel, status: working|needs-you|done|error|paused
  activity?, activityStartedAt?, costUsd, delegatedByKey?, sessionId?, lastActiveAt?
  index by_threadId_and_key

agentLive      (an orchestrator's live step while its turn runs; deleted after)
  threadId, organizationId, agentKey, live: { phase, label, at, step }
  index by_threadId_and_agentKey, by_organizationId

threadActivities (timeline; one row per entry, mirrors web Activity union)
  threadId, organizationId, at, authorKey? (agent key | "user:<userId>" | undefined = system)
  type: signal|message|delegation|update|approval|pr|event|handoff|report
  + payload fields per type, same names as apps/web/src/lib/mock-thread.ts
    (authorId/fromId/toId/actorId/resolvedBy hold participant keys)
  index by_threadId_and_at, by_threadId_and_type_and_at

threadLinks  threadId, kind, provider, ref, title, url, state?, detail?, how,
             linkedByKey?, source?, prNumber?, removedAt?, at
  index by_threadId_and_at

sessions   (one harness run)
  organizationId, threadId, agentKey, roleId, harnessId, modelId, task
  repositoryId?, branch?, prNumber?, prUrl?
  state: starting|running|waiting|paused|finished|failed
  driver: { kind: "agent" } | { kind: "human", userId }
  runAsUserId? (whose harness login runs it), runnerName?, cliSessionId?,
  costUsd, startedAt, updatedAt, endedAt?, error?
  index by_organizationId_and_updatedAt, by_threadId_and_agentKey, by_branch
sessionItems  sessionId, organizationId, seq, at, type: thought|tool-call|tool-result|message|review
  + the web SessionItem fields flat (no `payload`, no `id`)
  index by_sessionId_and_seq
sessionChecks  sessionId, organizationId, runKey, headSha, name, status: running|passed|failed
  (CI runs on the session branch; a new head sha replaces the old runs)
  index by_sessionId_and_runKey
orchestratorEvents  threadId, organizationId, at, kind, text, payload?, consumedAt?
  index by_threadId_and_consumedAt_and_at
```

Workers and runs: a worker is its role inside the thread. Delegating to a
role whose worker is idle (its session ended, or it is agent-driven and
`waiting`) reuses that worker (same key and branch, its PR carries over).
With the same harness, model and repository and an open session, the task
goes to that session as a follow-up turn (a `delegation` card, no new
session). Otherwise the open session ends (`completed`, container stopped)
and a new session starts on the same branch (the runtime checks out the
pushed work branch), with a `status` event "switched from <harness (model)>
to ..." when the harness or model changed. A new key (`fixer-2`, shown as
"Fixer 2") is only for parallel work while the worker is busy (starting,
running, or driven by a person). Sessions are the immutable record of each run. Role model
ids are catalog ids; `convex/harnessModels.ts` maps them to each CLI's
`--model` (no mapping = no flag, recorded as `default`), validates role
pairings and turns raw CLI failures into one short sentence (raw output stays
in `sessions.error` and a transcript tool-result).

Human participants = workspace members who posted, were mentioned, or created
the thread (derived; `authorKey = "user:<id>"`).

## Triggers

1. **Signal**: after `signalIngest.process` creates/rematches a signal with
   `decision.kind === "matched"` and action `open-thread` (or `hand-off`, or
   `notify`), schedule `threadDispatch.fromSignal`. It creates the thread
   (status `todo`), the `signal` activity + source link, adds the lead agent,
   sets `signals.threadId` and `dispatch: "dispatched"`, and wakes the
   orchestrator with the signal + rule. `unmatched` signals stay pending
   (a human can "Open thread" from the signal sheet -> same function).
2. **Manual**: New thread dialog / dashboard composer -> `threads.create`
   (title, brief, repo, optional `orchestratorId`, `modelId`, `effort`). A
   picked specialist gets the thread as a hand-off from the creator (the
   lead joins idle); the model/effort are pinned on that orchestrator's
   `threadAgents` row (`modelPinned`, `reasoningEffort`) and read by
   `orchestratorContext.load`. Omitted = the lead wakes on its own model.
3. **Human message** in a thread: stored as `message`. Mentions of a worker
   (`@fixer`) are forwarded to that worker's session as a follow-up turn
   (unless a human is driving it). If the lead or nobody is mentioned, the
   orchestrator wakes.
4. **Session events** from the runtime callback: transcript items append to
   `sessionItems`; `finished`/`failed` update the agent, post an `update`,
   and wake the orchestrator.
5. **GitHub**: `workflow_run` / `check_suite` / `pull_request` webhooks whose
   head branch matches a `sessions.branch` update that thread's `pr` activity
   checks and wake the orchestrator on completion (in addition to the normal
   signal path).
6. **Approval** answered -> wake the orchestrator with the decision.

## Orchestrator tools (`convex/orchestratorTools.ts`)

Implemented as plain internal functions + thin `createTool` wrappers so the
same functions can later be exposed as an MCP server.

| tool                                    | effect                                                                                                      |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `post_message(text)`                    | message activity from the orchestrator (length-capped)                                                      |
| `delegate(role, task, repository?)`     | reuses the role's idle worker (or adds one), `delegation` activity, starts a session (runtime `/run/start`) |
| `update_role(role, harness?, model?)`   | changes a role's harness/model; autonomous, or an approval granted after the role's last change             |
| `message_worker(agent, text)`           | follow-up turn in that worker's session                                                                     |
| `stop_worker(agent)`                    | stops the session                                                                                           |
| `open_pull_request(agent, title, body)` | GitHub App: PR from the session branch -> `pr` activity + link                                              |
| `request_approval(question, detail)`    | `approval` activity, thread `attention = needs-you`; wait                                                   |
| `set_status(status, note?)`             | thread status + `event` activity                                                                            |
| `hand_off(orchestrator, task, reason)`  | `handoff` activity, specialist orchestrator agent joins and takes its own turn                              |
| `recall_specialist(agent)`              | lead only: stops the specialist's workers, pauses it, `recalled` event                                      |
| `mark_pr_ready(agent)`                  | GraphQL markPullRequestReadyForReview; gated like `open_pull_request` (approval after the PR opened)        |
| `report(verdict, summary, findings)`    | specialists only: `report` activity to the lead, ends the turn, wakes the lead                              |
| `link(url, title?)`                     | thread link                                                                                                 |
| `wait(reason)`                          | ends the turn; the next event wakes it                                                                      |

Context given to every turn (system prompt, compact): charter, autonomy, the
roles it can delegate to (slug, purpose, harness, permission), repositories
(fullName, default branch), thread state (status, agents with status,
open PR + checks), each role's ask-first list. Autonomy `ask` => must
`request_approval` before `open_pull_request`. A worker stops before anything
on its role's ask-first list and asks through `ask_orchestrator`.

## Runtime Worker: run sessions (`packages/runtime`)

New routes (bearer `SERVICE_SECRET`, same as repo prep). Code:
`src/run-spec.ts` (validation, callback, git scripts), `src/run-stream.ts`
(CLI commands + output parsers), `src/session.ts` (the session itself).

```
POST /run/start   { userId, organizationId, sessionId, harnessId, model?,
                    repo: { fullName, cloneUrl, branch, workBranch },
                    snapshotKey?, gitToken, env?, prompt, instance? }
                  -> 202 { runnerName }            // "session:<sessionId>"
POST /run/message { userId, organizationId, runnerName, sessionId, text,
                    gitToken? }
                  -> 202 { queued }                // turns ahead of this one
POST /run/stop    { userId, organizationId, runnerName, sessionId }
                  -> 200 { stopped }               // false = already stopped
```

Validation (400 `bad_request`): `harnessId` is `claude-code`,
`github-copilot` or `cursor`; `sessionId`/`organizationId` are
`[A-Za-z0-9_-]`; `cloneUrl` is `https://github.com/<owner>/<repo>.git`;
`workBranch` differs from `branch`; `snapshotKey` must be this org's
`repo-snapshots/v1/<org>/<repo>/<prep>.tar.zst`; `prompt`/`text` 1-32000
chars; `instance` one of `basic | standard-1 | standard-2` (default
`basic`); `env` defaults to `{}`; `gitToken` may be `""` (public clone, no
push); `runnerName` must equal `session:<sessionId>`. `/run/start` is
idempotent per session (a retry returns 202 without a second turn).
`/run/message` and `/run/stop` answer 404 `not_found` for an unknown
session (or another user's), `/run/message` 409 `invalid_state` after stop.
`gitToken` on `/run/message` replaces the stored one: installation tokens
expire after an hour, so Convex should send a fresh one with every
follow-up (pushes use the latest token).

The harness token comes from the user's vault (`UserVault`) on every turn,
like probes. The `TaskRunner` DO named `session:<sessionId>` holds the
session (state in its SQLite KV; git token + repo env sealed with
`CRED_KEY`) and keeps the container alive between turns. Turns are
serialized (a queue); stop kills the running exec, destroys the container
and posts `stopped`. A 60 s alarm watches running turns (a turn the DO lost
to eviction posts `failed` "The turn was interrupted."); after 30 min
without turns the container is destroyed. A later message sets it up again
(fresh clone/restore + the pushed work branch), but the CLI conversation
starts over then (CLI history lives in the container). Turn timeout 60 min.

Turn = one CLI exec in `/home/agent/work` (token as its env var, repo env
minus credential vars, `HOME=/home/agent`):

- Claude Code 2.1.330: `claude -p --output-format stream-json --verbose
  --dangerously-skip-permissions --append-system-prompt <Handoff note>
  [--model <model>] [--resume <cliSessionId>]`, prompt on stdin.
  `IS_SANDBOX=1` is required: the container runs as root and Claude refuses
  `--dangerously-skip-permissions` as root otherwise. `cliSessionId` =
  `session_id`; `costUsd` = the result line's `total_cost_usd` (this turn).
- Cursor: `cursor-agent --print --output-format stream-json --force --trust
  [--model m] [--resume <session_id>] -- <prompt>` (best-effort parsing of
  its documented events; unverified with a real key).
- Copilot 1.0.114: `copilot --prompt=<text> --allow-all --no-ask-user
  --no-auto-update --no-color --silent --session-id=<uuid>`; the runtime
  picks the uuid (it both names a new session and resumes it). Plain text:
  one `message` item at the end of the turn, no tool items, no cost.

Setup: restore the repo snapshot from R2 if present
(`zstd -d -c | tar -C /home/agent -x`; a missing object falls back to the
clone), else shallow clone (depth 50); fetch the base branch (and the work
branch if it already exists on the remote), `git checkout -B <workBranch>`;
git identity "Handoff Agent" `<agent@handoff.local>`. `started` is posted
once, after the first setup. After each turn: `git add -A`, commit (hooks
off) if anything is staged, push `HEAD:refs/heads/<workBranch>` with the
token when HEAD differs from the remote work branch (or, before the first
push, from the base). Diff stats are `git diff --shortstat
origin/<base>...HEAD`.

Callback `POST /harness/callback` with `kind: "run"` (posted in order):

```
{ kind: "run", organizationId, userId, sessionId,
  event: "started" | "items" | "turn-finished" | "failed" | "stopped",
  cliSessionId?, items?: SessionItem[] (<= 50 per post, text clamped),
  result?: { text (final assistant text, <= 4KB), pushed: boolean,
             branch?, commitSha?, filesChanged?, additions?, deletions?,
             costUsd? }, error? }
```

- `items` are sent every ~1.5 s or at 50 items, each body < 64 KB.
  Clamps: tool output 2 KB (keeps the end), message/thought 4 KB, tool-call
  command 1 KB; secrets (harness token, git token, env values, token
  shapes) are redacted. Item ids are `t<turn>-<n>` (unique per session);
  `message.authorId` is `"agent"` (Convex maps it to the worker's key).
  The user's own prompt is not echoed back as an item.
- `turn-finished`: the CLI succeeded. `error` is set when the push failed
  or there was no git token to push with (`pushed: false` then).
  `branch`/`commitSha` are set once the work branch exists on the remote.
- `failed`: setup failed (`error` only), or the CLI reported an error / a
  non-zero exit / the timeout (then `result` is set too: the turn's work is
  still committed and pushed).
- `stopped`: after `/run/stop`; no `turn-finished` for the killed turn.

## People messaging a session

`sessionQueue.send(sessionId, text)`: while the session is in a turn (or not
started) the message is stored in `sessionQueue` and shown at the end of the
transcript as queued; `sessionQueue.cancel` takes it back (author only). When
the turn ends (`turn-finished`), the same mutation that applies it delivers
every queued message, oldest first, as one follow-up turn: transcript
`message` items, then `/run/message` with their text joined and a stable
`messageId` (`queue:<first id>`), so the runtime queues a retry once. The
runtime runs it with each harness's resume (`--resume`, `codex exec resume`,
`--session-id`, `--conversation`). An idle session takes the message at once;
a finished or failed one is reopened with it; a paused one keeps it until
Start. Stop is the only interrupt. Driving by a person is only Continue in
Claude (Remote Control); `sessions.handBack` ends it.

## Web

`use-thread-state.ts` keeps its return shape but reads Convex
(`api.threads.get`, `api.threads.timeline`, `api.sessions.*`). Threads list,
my threads, detail, session sheet, sessions pages, composer, approvals, links,
new thread dialog become real. The orchestrator model picker lists
OpenRouter models (GLM default, Anthropic models).

## Implementation notes (backend, first version)

- Wake mechanism: `orchestratorWake.wake({ threadId, reason, text?, payload? })`
  appends an `orchestratorEvents` row; when no turn runs it bumps
  `orchestrator.turnSeq` and schedules `orchestratorRuntime.turn({ threadId,
  turnSeq })` plus a `recover` watchdog at +10 min. A turn reads
  `orchestratorRuntime.pendingEvents` and must end with
  `orchestratorRuntime.finishTurn({ threadId, turnSeq, consumedIds })`, which
  starts the next turn if events are still pending. A finish with an old
  `turnSeq` only consumes its events.
- `signals.dispatch` gains `"dispatched"`; `signals.threadId` points at the
  thread. Manual open: `signals.openThread`.
- Run callback (`kind: "run"`) bodies may be up to 64KB (other callbacks stay
  at 16KB). `result.costUsd` is the cost of that turn; it is added to the
  session, agent and thread. Item `id`/`authorId` from the runtime are ignored
  (Convex assigns `seq`; runtime `message` items are authored by the agent).
- The harness `gitToken` follows the role permission: `read-only` ->
  contents:read, `edit-code` -> contents:write, `open-prs` -> contents:write +
  pull_requests:write. `open_pull_request` mints its own pull_requests:write
  token.
- The run-as identity is always the workspace (`WORKSPACE_RUN_AS`): one
  harness connection per workspace and harness, used by every run, else the
  run is blocked (`needs_connection`). See the header of `convex/runAs.ts`.
- CI routing and PR review feedback need the GitHub App subscribed to
  `check_suite`, `check_run`, `pull_request`, `pull_request_review`,
  `pull_request_review_comment` and `issue_comment`; the setup script
  subscribes them, and `bun scripts/setup-github-app.ts --check` lists the
  ones an older App is missing.
- Specialist orchestrators: every orchestrator agent of a thread has its own
  agent-component thread, context (its charter, autonomy, own roles only,
  budget = `perThreadCapUsd` over its own model cost + its workers) and wake
  queue. The lead's turn state is `threads.orchestrator` (events without
  `agentKey`); a specialist's is `threadAgents.turn` + `agentThreadId`
  (events with its `agentKey`, index
  `by_threadId_and_agentKey_and_consumedAt_and_at`). `orchestratorRuntime.turn`
  / `finishTurn` / `orchestratorWake.recover` take an optional `agentKey`.
  `hand_off` wakes only the specialist. Its tools: the lead's minus
  `hand_off`/`recall_specialist`/`set_status`, plus `report`. Worker
  callbacks, CI and hand-backs wake the worker's owner (`delegatedByKey`
  when that's an unpaused specialist, else the lead); `@qa` mentions and
  approvals a specialist asked for wake that specialist. Out of budget, a
  specialist reports `blocked`.
- CI pull fallback (`threadCiPoll.ts`): after a pushed turn and after a PR
  opens, the session branch head's check runs + commit statuses are polled
  (20 s, then 30/45/60 s, up to 30 min) into `sessionChecks` (replacing
  webhook rows) and the PR card's checks; each poll also refreshes the PR's
  diff stats, title and draft/open/merged/closed state (card + link).
  `sessions.ci` holds the poll (`seq`, `state` polling|complete|none|timeout,
  `notified`); no checks 3 min after the push = `none` ("no CI configured" in
  the context). CI completion wakes the owner once per `<sha>:<state>`,
  shared with the webhook path.
- PRs open as drafts by default (`open_pull_request.draft` defaults true).
- `update` cards: the clamp of the worker's final text shows first;
  `threadSummaries.summarizeUpdate` rewrites it with `z-ai/glm-5.3-flash`
  (one or two sentences leading with the result, <= 200 chars) and adds the
  call's cost to the thread; failures keep the clamp. Turns that changed no
  files (or pushed nothing) get no branch/diff facts.
- Approvals carry an optional `purpose` ({kind: update_role, role,
  harness?, model?} | {kind: open_pr|mark_ready, agent} | {kind: delegate})
  set by `request_approval`; each gated tool needs an approved, unconsumed
  approval with its purpose (`consumedAt` is set once used). `update_role`
  accepts only its own purpose; free-form approvals still cover PRs (after
  the session start / PR open) and suggest-mode delegation.
- One orchestrator message per turn: a second `post_message` (or a
  `set_status` note after a post) is refused. A turn that calls no tool is
  re-prompted once; still nothing = a specialist reports `blocked` with its
  text, the lead posts nothing (logged). Specialists don't get `update_role`.
- PR cards and links are authored by the orchestrator that called
  `open_pull_request` (link how: "opened the PR from @fixer's branch").
- Turn results carry the turn's own commits (`newCommits`, `turnFilesChanged`
  / `turnAdditions` / `turnDeletions`; the runtime records HEAD before the
  CLI runs). `update` facts only appear when the turn added commits
  (`facts` is omitted otherwise); `commitSha` is only sent then.
  `costUsd` is the turn's own cost: Claude Code's `total_cost_usd` is
  cumulative for a resumed conversation, so the runtime sends the
  difference from the previous turn's total.
- Human-driven turns that push commits post a short worker `update`
  ("Pushed c4e5728 while @dana drove: ...") and append to
  `sessions.driverCommits`; hand-back wakes the owner with those commits and
  the driver's last instruction, then clears them.
- A signal's status follows its thread: `acknowledged` when the thread
  opens, `resolved` when it's done (`statusChangedBy: "thread:<id>"`); a
  status a person set is never overridden.
- `threads.humanUserIds` (cap 50) lists members who created, posted, were
  mentioned, answered an approval or took over; `threads.list` rows carry
  `involvesViewer`. Backfill: `migrations:threadHumanUsers`.
- `sessions.endReason`: completed | stopped | failed (set when a session
  ends; older rows have none). A `waiting` agent-driven session is idle and
  takes follow-ups.
- Live progress (`orchestratorLive.ts`, `agentLive.ts`): orchestrator turns
  write their current step ("Delegating to @fixer") to `agentLive`, not to
  `threadAgents`, so the frequent writes don't re-run `threads.get` /
  `list`. Writes are >= 1 s apart per agent; a step still waiting for its
  slot is replaced by the newer one. Read by `threads.liveFor({ threadId })`
  (thread page) and `threads.liveForWorkspace` (list typing dots); the web
  merges them into the agents as `live`.
- Turn step cap (`MAX_STEPS` = 8): the last step may only call `wait` (a
  specialist: `report` or `wait`), so every turn ends waiting even when
  retries (a refused message, a schema error) used up its steps.
- Worker reports: with the Handoff MCP server (also in local dev, see
  docs/handoff-mcp-design.md "WP4 notes"), workers end a turn with
  `report_result`; `finishTurn` posts one `update` card from it (summary +
  facts) and wakes the owner with the structured report. Without it, the
  summarizer fallback posts the card (no swap).
- `inbox.list` pages read at most 50 rows (`maximumRowsRead`).

## Reliability (2026-11)

What keeps threads moving when something fails (backend paths under
`packages/backend/convex/`, runtime under `packages/runtime/src/`):

- **Turn retry and escalation** (`orchestratorWake.ts`): a failed lead turn
  keeps its events and is retried after `RETRY_DELAYS_MS`; past
  `MAX_TURN_RETRIES`, or when a retry can't help, the thread is escalated to
  a person. A dead turn is replaced after `STALE_TURN_MS` (6 min), above the
  live turn's own `TURN_BUDGET_MS` (`orchestratorLive.ts`).
- **Validated waits** (`orchestratorContext.ts`): `wait` names what will wake
  the thread and is refused when nothing can.
- **Stall detector** (`threadStall.ts`): a cron finds threads idle without a
  valid wait, wakes the lead with `stall-check`, then escalates.
- **Session watchdog** (`sessionWatchdog.ts`): asks the runtime for
  `/run/status` on silent sessions and reconciles lost starts and finishes.
- **Run-callback outbox and `seq` dedupe** (`outbox.ts` in the runtime,
  `sessions.ts`): every run callback carries a growing `seq` and is resent
  until Convex acknowledges it; a callback at or below the last applied `seq`
  is ignored. A changed to-do list queued behind other callbacks (the run's
  `started` above all) also goes ahead on its own as `kind: "run-todos"`
  with its callback's `seq` (one attempt, `sessionTodoWrites.ts` keeps the
  newest), so an agent's progress shows without waiting for them. The
  session's DO writes its list one write at a time (`todoLane` in
  `session.ts`): a list sent ahead never meets a callback carrying one at
  Convex, and a callback whose list already landed goes without it, so the
  list's row never sees a write conflict.
- **Light HTTP path** (`http.ts`, `httpPaths.ts`): every HTTP request loads
  `http.ts` and its static imports, so it imports only the run callback's
  handler; Better Auth (`authHttp.ts`), MCP, signals, OAuth and GitHub
  handlers are imported by the requests that use them.
- **Pre-turn git sync and merge-based push recovery** (`git-sync.ts` in the
  runtime): each turn fetches the base, work and `fetchRefs` refs first; a
  rejected push is recovered by a merge, never by discarding commits.
- **Merge gate** (`orchestratorMerge.ts`, `mergeSafety.ts`): one CI rule,
  review state, exact `ci_scope` waivers, and a person's approval for risky
  PRs or a red base in every permission mode.
- **PR feedback loop** (`prFeedback.ts`): reviews and comments arrive by
  webhook or poll, wake the lead with `pr-review` and reach the worker.
- **Base-branch health** (`baseHealth.ts`): the default branch's failing
  checks, so failures already on the base are reported as pre-existing.
- **Concurrency queue** (`sessionCapacity.ts`): a per-workspace run cap with
  a queue, and auto-resume once a usage limit resets.
