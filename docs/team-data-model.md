# Team data model: agent roles and orchestrators

Agent roles and orchestrators move from mock data (`apps/web/src/lib/mock-orchestrators.ts`, `mock-orchestrator-store.ts`) to Convex. This phase is persistence and CRUD only; orchestrators don't run yet (later: signals first, then threads orchestrated with AI SDK or a LangGraph-style runtime).

## Entities

All tables: `organizationId: v.string()`, `createdBy`, `updatedBy` (Better Auth user ids), `updatedAt`, `revision: v.number()` (optimistic concurrency, later a snapshot key for runs), `archivedAt: v.optional(v.number())` (soft archive; future threads/sessions reference these).

**`orchestrators`**

- Identity: `slug`, `name`, `icon` (union of the mock icons), `isLead`, `position`.
- Behaviour: `charter`, `scope: v.array(v.string())`, `autonomy` (`suggest | ask | autonomous`), `modelId: v.string()`, `status` (`online | paused`).
- Limits: `perThreadCapUsd`, `monthlyCapUsd`, `warnAtPercent`.
- Escalation: `escalateTo` (`lead | on-call`), `onCallUserId?`, `escalations: v.array({ key, title, description, enabled })` (embedded, max 20).
- Delegation: `acceptsHandoffs: v.boolean()` on specialists (replaces the lead's `delegatesTo[]`); `recallPolicy?` lead only.

- Org chart: `parentOrchestratorId?` (a team under another team; index `by_parentOrchestratorId`), `manager?` (a business manager: one agent that runs the business), `departmentIdeas?` (departments it may add later). See "Business manager" below.

**`agentRoles`**

- `orchestratorId: v.id("orchestrators")`, `slug`, `name`, `purpose`, `instructions`.
- `harnessId` (live harnesses only: `claude-code | github-copilot | cursor`), `modelId: v.string()`.
- `integrationIds: v.array(v.string())`, `permission` (`read-only | edit-code | open-prs`), `askFirst` (optional, plain-language items a worker stops and asks a person about first; default "spending money", "deleting things", "sending anything to people outside"). Deprecated, kept so old rows validate: `approvals` (the old dev-only gates, moved into `askFirst` by `teamSeed.refreshDesktopRoleText` when a person had changed them) and `budgetPerSessionUsd`.

**`orchestratorRules`** (own table: the signals runtime will query by org + source; references need integrity)

- `orchestratorId`, `position`, `source` (`sentry | posthog | github | any`), `condition`, `action` (`open-thread | ignore | notify | hand-off`), `enabled`.
- `assignRoleId?: v.id("agentRoles")`, `routeToOrchestratorId?: v.id("orchestrators")`.

**Dropped mock fields:** `Orchestrator.roleIds` and `delegatesTo` (derived by index); run data with nothing behind it yet: `monthSpend`, `weekStats`, `AgentRole.stats`, `TriageRule.matches`, `recentDecisions` (UI shows "No activity yet"); `teammates` (use workspace members); Codex harness on roles (parked, remap to a live harness).

**Lifecycle:** archiving a specialist moves its roles to the lead and deletes rules routing to it; the lead can't be archived; archiving a role nulls `assignRoleId` on rules.

**Business manager (org chart):** when someone describes their business or asks for work across it, the Home lead may offer one manager (a show_ui `create_manager` button it names; a click runs `orgChart.createManager`, one per workspace) with no departments; it adds one with `add_department` behind one approval ("Add a Marketing team under Riyadh Shop Manager?"). Teams nest at most `MAX_TEAM_DEPTH` (3) levels, at most 8 under one team, never in a loop, and the lead is never nested (`orgChartModel.ts`). On a thread, a team hands work to its own teams with `hand_off` (at most 4 orchestrators deep, 6 working children, 16 teams per thread, `handOffChain.ts`); reports and cost go up one level at a time; a nested team's `request_human` goes to the thread's lead, which asks the person once for every team (`teamAsks.ts`). Home chats default to the manager and the tasks it starts are led by it. Archiving a team moves its roles and sub-teams to its parent (else the lead) and stops its running work.

## Indexes, access, limits

- `orchestrators`: `by_organizationId_and_slug`, `by_organizationId_and_archivedAt_and_position`, `by_organizationId_and_isLead`.
- `agentRoles`: `by_organizationId_and_slug`, `by_organizationId_and_archivedAt`, `by_orchestratorId_and_archivedAt`.
- `orchestratorRules`: `by_orchestratorId_and_position`, `by_organizationId_and_source_and_enabled`, `by_routeToOrchestratorId`, `by_assignRoleId`.
- Bounded `.take()` with caps enforced on insert: 50 orchestrators, 200 roles, 50 rules per orchestrator.
- Slug unique per org (checked by index in the mutation; server appends `-2`, `-3`).
- Reads: `resolveActive` (any member). Writes: `requirePermission(ctx, { agent: ["manage"] })`, capability labelled "Manage agents and orchestrators"; the UI gates edit controls on `capabilities`.
- Rate limit `teamWrite` (token bucket, 120/h, capacity 30), keyed `org:user`.
- Cleanup: `teamCleanup.ts` `deleteWorkspaceTeam(ctx, organizationId)`, called from `workspaces.deleteWorkspaceData`.

## Functions (shared interface)

`orchestrators.ts`

- `list({})` -> `OrchestratorView[]` (doc + `roleCount`)
- `getBySlug({ slug })` -> `OrchestratorView & { rules: RuleView[] } | null`
- `create({ name, icon, charter, scope, autonomy, copyRoleIds })` -> `{ id, slug }`
- `update({ id, expectedRevision, patch, rules? })` (rules reconciled by optional `id`)
- `setStatus({ id, status })`, `archive({ id })`
- `ensureDefaults({})` (idempotent; the web calls it when `list` is empty)

`agentRoles.ts`

- `list({})` -> `AgentRoleView[]`
- `create({ orchestratorId, ...fields })` -> `{ id, slug }`
- `update({ id, expectedRevision, patch })`, `archive({ id })`

Errors: `ConvexError({ code, message })`; `code: "conflict"` on a stale `expectedRevision`.

Internal: `teamModel.ts` (validators, caps, `requireOwned`, `freeSlug`), `teamSeed.ts` (`DEFAULT_TEAM` from the mock team minus stats; `ensureTeam(ctx, organizationId, userId)` no-op when a lead exists; `internal.teamSeed.seed({ organizationId })`). Seeding also runs from `afterCreateOrganization` in `auth.ts`. Mock `id` becomes `slug`; the lead (`LEAD_ID`) gets `isLead` and slug `handoff`.

## Web

- `apps/web/src/lib/team.ts`: `orchestratorsQuery`, `agentRolesQuery` (`convexQuery`), hooks `useOrchestrators`, `useAgentRoles`, `useOrchestratorBySlug` (same names as the mock store so components swap imports).
- `apps/web/src/lib/team-types.ts`: view types and label maps moved out of the mocks.
- Mutations via `useMutation(...).withOptimisticUpdate` (pattern in `lib/preferences.ts`) for status toggle, rule enable, role save; await create/archive then navigate. Conflict -> toast + reset draft.
- Loading skeletons, existing empty rows, read-only without `agent:manage`.
- Thread, session and signal mocks keep `mock-orchestrators.ts` for now; `OrchestratorAvatar` takes `{ icon, isLead }`.
