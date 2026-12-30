import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { agentActionFields } from "./activityModel";
import {
  agentFileChangeFields,
  agentFileFields,
  agentFileSnapshotFields,
} from "./agentFileModel";
import { agentHandoffFields } from "./agentHandoffModel";
import { agentMemoryFields } from "./agentMemoryModel";
import { apiTokenFields } from "./apiTokenModel";
import { deletedAppFields } from "./appLifecycleModel";
import {
  artifactFields,
  artifactRowFields,
  artifactVersionFields,
} from "./artifactModel";
import {
  attachmentUploadFields,
  threadAttachmentFields,
} from "./attachmentModel";
import { auditLogFields } from "./auditModel";
import { memberSpendFields, orchestratorSpendFields } from "./budgetModel";
import {
  inboxConnectionStatusValidator,
  inboxContactValidator,
  inboxDirectionValidator,
  inboxDraftStatusValidator,
  inboxProviderValidator,
  inboxSyncStateValidator,
} from "./customerInboxModel";
import { databaseKindValidator } from "./databaseModel";
import { desktopNotificationFields } from "./desktopNotifyModel";
import {
  githubInstallationFields,
  githubSetupRequestFields,
  repositoryFields,
  repositoryPrepFields,
  repositorySecretFields,
} from "./githubModel";
import {
  attemptErrorValidator,
  attemptStatusValidator,
  connectionHealthValidator,
  connectionStatusValidator,
  harnessIdValidator,
  loginModeValidator,
} from "./harnessProtocol";
import { inboxItemFields } from "./inboxModel";
import {
  authFailureReasonValidator,
  integrationScopeValidator,
} from "./integrationProviders";
import { memberProfileFields } from "./memberProfileModel";
import {
  orchestratorMemoryFields,
  orchestratorReflectionFields,
} from "./memoryModel";
import { pendingMessagePartFields } from "./messagePartModel";
import { orchestratorTurnStatFields } from "./orchestratorHistory";
import {
  phoneDeviceFields,
  phoneGatewayFields,
  phonePairingFields,
} from "./phoneModel";
import { storedPreferenceFields } from "./preferenceFields";
import { pictureSourceValidator } from "./profile";
import {
  routineFields,
  routineFileActionFields,
  routineRunFields,
} from "./routineModel";
import { sessionTodoFields } from "./sessionTodoModel";
import {
  signalEventFields,
  signalFields,
  signalSourceFields,
  signalSourceSecretFields,
} from "./signalModel";
import {
  skillCatalogCacheFields,
  skillDescriptionCacheFields,
  skillFilesFields,
  skillInstallFields,
  skillPackageFields,
} from "./skillModel";
import {
  agentRoleFields,
  orchestratorFields,
  orchestratorRuleFields,
} from "./teamModel";
import { teamTemplateIdValidator } from "./teamTemplateModel";
import {
  agentLiveFields,
  orchestratorEventFields,
  orchestratorStateValidator,
  sessionCheckFields,
  sessionFields,
  sessionItemValidator,
  threadActivityValidator,
  threadAgentFields,
  threadCounterFields,
  threadFields,
  threadLinkFields,
  threadNumberReservationFields,
  turnWorkFields,
} from "./threadModel";
import { threadRoleOverrideFields } from "./threadRoleOverrides";
import { threadPlanFields, threadTodoFields } from "./threadTodoModel";
import { agentUsageDayFields, planLimitFields } from "./usageModel";
import { workerReportFields } from "./workerReportModel";

// App tables. Better Auth's tables (user, session, organization, member,
// invitation, organizationRole, ...) live in the local betterAuth component
// (convex/betterAuth/schema.ts). Ids of those records are stored here as
// strings (`userId`, `organizationId`).
export default defineSchema({
  // Threads, their agents, timeline, links, harness sessions and the
  // orchestrator wake-up queue (docs/threads-runtime-design.md,
  // threadModel.ts).
  threads: defineTable(threadFields)
    .index("by_organizationId_and_updatedAt", ["organizationId", "updatedAt"])
    .index("by_organizationId_and_number", ["organizationId", "number"])
    // A member's Home chats (chats.ts): the open ones (archivedAt unset)
    // newest first, and the archived ones, last archived first.
    .index("by_orgId_and_createdBy_and_kind_and_archivedAt_and_updatedAt", [
      "organizationId",
      "createdBy",
      "kind",
      "archivedAt",
      "updatedAt",
    ])
    // Task threads started from a chat (chats.get).
    .index("by_parentChatId", ["parentChatId"])
    // nav.counts: open threads one member started.
    .index("by_organizationId_and_createdBy_and_status", [
      "organizationId",
      "createdBy",
      "status",
    ])
    .index("by_organizationId_and_status_and_updatedAt", [
      "organizationId",
      "status",
      "updatedAt",
    ])
    // Board columns (threads.boardColumn): one priority level at a time,
    // newest first within it.
    .index("by_organizationId_and_status_and_priority_and_updatedAt", [
      "organizationId",
      "status",
      "priority",
      "updatedAt",
    ])
    // A member's assigned threads by status (routingModel load, "Assigned
    // to me"). Unassigned threads sit under `assigneeUserId: undefined`.
    .index("by_organizationId_and_assigneeUserId_and_status", [
      "organizationId",
      "assigneeUserId",
      "status",
    ])
    // The sidebar's recent threads (navRecent.ts): what one member started or
    // is assigned to, newest activity first within a status.
    .index("by_organizationId_and_createdBy_and_status_and_updatedAt", [
      "organizationId",
      "createdBy",
      "status",
      "updatedAt",
    ])
    .index("by_organizationId_and_assigneeUserId_and_status_and_updatedAt", [
      "organizationId",
      "assigneeUserId",
      "status",
      "updatedAt",
    ])
    // Overdue scheduled starts (routines.sweep). Unscheduled threads sit
    // under `scheduledStartAt: undefined`, before every number.
    .index("by_scheduledStartAt", ["scheduledStartAt"])
    // Open threads by status, least recently updated first (threadStall.ts).
    .index("by_status_and_updatedAt", ["status", "updatedAt"])
    // Cross-thread search (threadSearch.ts) over every thread's title.
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["organizationId"],
    }),
  // Saved, scheduled agent runs and their run history (routineModel.ts,
  // routines.ts, docs/plans/routines.md).
  routines: defineTable(routineFields)
    .index("by_organizationId_and_createdAt", ["organizationId", "createdAt"])
    .index("by_organizationId_and_ownerUserId", [
      "organizationId",
      "ownerUserId",
    ])
    // Overdue active routines (routines.sweep).
    .index("by_status_and_nextRunAt", ["status", "nextRunAt"])
    // Event routines: the ones an event reaches (routineEvents.ts) and the
    // folder routines the desktop host watches (routines.watchList).
    .index("by_organizationId_and_triggerKind", [
      "organizationId",
      "triggerKind",
    ])
    .index("by_triggerKind_and_status", ["triggerKind", "status"]),
  routineRuns: defineTable(routineRunFields)
    .index("by_routineId_and_firedAt", ["routineId", "firedAt"])
    .index("by_routineId_and_status", ["routineId", "status"])
    // One run per event (routines.fireEvent).
    .index("by_routineId_and_eventKey", ["routineId", "eventKey"])
    // Retention (routines.sweep deletes runs older than 90 days).
    .index("by_firedAt", ["firedAt"]),
  // "Do this on my computer" sentences + commands a person said yes to
  // once (computerActions.ts): later clicks run without asking again.
  computerApprovals: defineTable({
    userId: v.string(),
    organizationId: v.string(),
    /** SHA-256 of computerCommandModel.approvalText. */
    key: v.string(),
    approvedAt: v.number(),
  }).index("by_userId_and_key", ["userId", "key"]),
  // Moves and renames agents made in folder routines (routineFiles.ts).
  routineFileActions: defineTable(routineFileActionFields)
    .index("by_routineId_and_createdAt", ["routineId", "createdAt"])
    .index("by_createdAt", ["createdAt"]),
  threadCounters: defineTable(threadCounterFields).index("by_organizationId", [
    "organizationId",
  ]),
  threadNumberReservations: defineTable(threadNumberReservationFields)
    .index("by_organizationId_and_number", ["organizationId", "number"])
    .index("by_organizationId_and_userId_and_reservedAt", [
      "organizationId",
      "userId",
      "reservedAt",
    ]),
  threadAgents: defineTable(threadAgentFields)
    .index("by_threadId_and_key", ["threadId", "key"])
    // Specialists' turns marked running (orchestratorWake.recoverAfterRestart).
    .index("by_turn_running", ["turn.running"])
    // Threads an orchestrator joined, newest first (orchestratorDecisions.ts).
    .index("by_orchestratorId_and_kind", ["orchestratorId", "kind"])
    // An orchestrator's active threads (teamActivity.orchestratorActivity).
    .index("by_orchestratorId_and_kind_and_status", [
      "orchestratorId",
      "kind",
      "status",
    ])
    // Agents working right now in a workspace (teamActivity.workingNow).
    .index("by_organizationId_and_status", ["organizationId", "status"]),
  // Work one team's agent handed to another (agentHandoffModel.ts): the
  // task it came from, the task opened for the target, and the result.
  agentHandoffs: defineTable(agentHandoffFields)
    .index("by_fromThreadId_and_createdAt", ["fromThreadId", "createdAt"])
    .index("by_toThreadId", ["toThreadId"])
    .index("by_organizationId", ["organizationId"]),
  // Finished orchestrator turns' steps ("Worked for 1m 12s", turnWork.ts).
  turnWork: defineTable(turnWorkFields).index("by_threadId_and_endedAt", [
    "threadId",
    "endedAt",
  ]),
  // Orchestrators' live progress during a turn (agentLive.ts).
  agentLive: defineTable(agentLiveFields)
    .index("by_threadId_and_agentKey", ["threadId", "agentKey"])
    .index("by_organizationId", ["organizationId"]),
  // The thread plan the lead keeps with update_todos (threadTodos.ts).
  threadTodos: defineTable(threadTodoFields).index("by_threadId_and_position", [
    "threadId",
    "position",
  ]),
  // The plan's id counter and card counts, off the thread doc (threadTodos.ts).
  threadPlans: defineTable(threadPlanFields).index("by_threadId", ["threadId"]),
  // The lead orchestrator's turn/wait state, one row per thread
  // (orchestratorWake.ts). Absent = the thread's legacy `orchestrator` field.
  threadTurns: defineTable({
    threadId: v.id("threads"),
    state: orchestratorStateValidator,
  })
    .index("by_threadId", ["threadId"])
    // Turns marked running, for the startup pass (orchestratorWake.recoverAfterRestart).
    .index("by_state_running", ["state.running"]),
  // Agents' own to-do lists, one row per session (sessionTodos.ts).
  sessionTodos: defineTable(sessionTodoFields)
    .index("by_sessionId", ["sessionId"])
    .index("by_threadId", ["threadId"]),
  // Per-thread worker harness/model overrides (threadRoleOverrides.ts).
  threadRoleOverrides: defineTable(threadRoleOverrideFields).index(
    "by_threadId_and_roleId",
    ["threadId", "roleId"]
  ),
  // Handoff tool writes and denied calls (auditModel.ts, auditLog.ts).
  // The Activity timeline: what agents did, each with its way back
  // (activityModel.ts, activity.ts).
  agentActions: defineTable(agentActionFields)
    .index("by_organizationId_and_at", ["organizationId", "at"])
    .index("by_organizationId_and_agentName_and_at", [
      "organizationId",
      "agentName",
      "at",
    ])
    .index("by_at", ["at"]),
  auditLog: defineTable(auditLogFields)
    .index("by_organizationId_and_at", ["organizationId", "at"])
    .index("by_organizationId_and_target_ref", ["organizationId", "target.ref"])
    .index("by_at", ["at"]),
  // Handoff on your phone (desktop app; phoneModel.ts, phone.ts): paired
  // devices, one-time pairing codes and the host's gateway addresses.
  phoneDevices: defineTable(phoneDeviceFields)
    .index("by_tokenHash", ["tokenHash"])
    .index("by_userId", ["userId"]),
  phonePairings: defineTable(phonePairingFields)
    .index("by_tokenHash", ["tokenHash"])
    .index("by_userId", ["userId"])
    .index("by_usedAt_and_expiresAt", ["usedAt", "expiresAt"]),
  phoneGateway: defineTable(phoneGatewayFields),
  // MCP API tokens and worker session tokens (apiTokenModel.ts, apiTokens.ts).
  apiTokens: defineTable(apiTokenFields)
    .index("by_hash", ["hash"])
    .index("by_organizationId_and_userId", ["organizationId", "userId"])
    .index("by_sessionId", ["sessionId"]),
  // A worker's report_result for its current turn (workerReports.ts).
  workerReports: defineTable(workerReportFields).index("by_sessionId", [
    "sessionId",
  ]),
  threadActivities: defineTable(threadActivityValidator)
    .index("by_threadId_and_at", ["threadId", "at"])
    .index("by_threadId_and_type_and_at", ["threadId", "type", "at"])
    // A person's message by the composer's id (threads.postHumanMessage).
    .index("by_threadId_and_clientId", ["threadId", "clientId"])
    // Pending approvals, for the startup pass (approvalRestart.ts).
    .index("by_type_and_state", ["type", "state"])
    // Answers still on their way to a worker (approvalRestart.ts).
    .index("by_undeliveredAnswer_at", ["undeliveredAnswer.at"])
    // Full-text search over what was said and found (threadSearch.ts
    // findActivityHits): messages by `body`; updates, reports and hand-offs
    // by `summary`. Only rows with the field are indexed.
    .searchIndex("search_body", {
      searchField: "body",
      filterFields: ["organizationId"],
    })
    .searchIndex("search_summary", {
      searchField: "summary",
      filterFields: ["organizationId"],
    }),
  // Every path a message, update or report presented (presentedFiles.ts):
  // `presentedFiles.urls` signs only these (and what is inside them), and
  // newest first they are the Results tab (`presentedFiles.results`).
  presentedPaths: defineTable({
    organizationId: v.string(),
    threadId: v.id("threads"),
    path: v.string(),
    /** The message, update or report that presented it (unset on old rows). */
    activityId: v.optional(v.id("threadActivities")),
  })
    .index("by_organizationId_and_path", ["organizationId", "path"])
    .index("by_organizationId", ["organizationId"]),
  // What agents make beside the chat: documents, tables, images, pages,
  // files, forms and apps (artifactModel.ts, artifacts.ts, apps.ts). A task's
  // or chat's artifacts, a workspace's newest (Results) and its apps (Apps).
  artifacts: defineTable(artifactFields)
    .index("by_threadId_and_updatedAt", ["threadId", "updatedAt"])
    .index("by_organizationId_and_updatedAt", ["organizationId", "updatedAt"])
    .index("by_organizationId_and_kind_and_updatedAt", [
      "organizationId",
      "kind",
      "updatedAt",
    ])
    // Apps › Archived (appLifecycle.ts).
    .index("by_organizationId_and_archivedAt", [
      "organizationId",
      "archivedAt",
    ]),
  // An app a person deleted: what chats, routines and links that still
  // name it show ("This app was deleted"), and whether its records are
  // all gone yet (appLifecycle.ts).
  deletedApps: defineTable(deletedAppFields)
    .index("by_artifactId", ["artifactId"])
    .index("by_organizationId_and_deletedAt", ["organizationId", "deletedAt"]),
  // Every version an agent (or an edit in the panel) made of an artifact.
  artifactVersions: defineTable(artifactVersionFields).index(
    "by_artifactId_and_version",
    ["artifactId", "version"]
  ),
  // An app's records, by collection (a form's entries: "Daily sales", one
  // row a day; `collection` absent = "entries"), newest last.
  artifactRows: defineTable(artifactRowFields)
    .index("by_artifactId_and_createdAt", ["artifactId", "createdAt"])
    .index("by_artifactId_and_collection_and_createdAt", [
      "artifactId",
      "collection",
      "createdAt",
    ]),
  // Artifacts and UI blocks an agent made this turn, waiting for its next
  // message, update or report to carry them (threadCore.insertActivity).
  pendingMessageParts: defineTable(pendingMessagePartFields).index(
    "by_threadId_and_authorKey",
    ["threadId", "authorKey"]
  ),
  // The PR head a PR-scoped approval request (open_pr, mark_ready, merge)
  // was filed for: threadOps.requestApproval keeps one pending card per
  // thread, purpose and head.
  // The workspace's "Ask me first" lines (askFirstLists.ts); one row per
  // workspace, none until a person edits the defaults.
  askFirstLists: defineTable({
    organizationId: v.string(),
    items: v.array(v.string()),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_organizationId", ["organizationId"]),
  approvalHeads: defineTable({
    threadId: v.id("threads"),
    activityId: v.id("threadActivities"),
    headSha: v.string(),
  })
    .index("by_activityId", ["activityId"])
    .index("by_threadId", ["threadId"]),
  threadLinks: defineTable(threadLinkFields).index("by_threadId_and_at", [
    "threadId",
    "at",
  ]),
  sessions: defineTable(sessionFields)
    .index("by_threadId_and_agentKey", ["threadId", "agentKey"])
    // Newest ended sessions of a thread ("Repeated failures", inboxNotify.ts).
    .index("by_threadId_and_endedAt", ["threadId", "endedAt"])
    .index("by_organizationId_and_updatedAt", ["organizationId", "updatedAt"])
    .index("by_branch", ["branch"])
    // A role's ended runs, newest last (teamActivity.roleActivity Recent /
    // roleStats).
    .index("by_roleId_and_endedAt", ["roleId", "endedAt"])
    // A role's open sessions by state, newest started last (Now).
    .index("by_roleId_and_state_and_startedAt", [
      "roleId",
      "state",
      "startedAt",
    ])
    // Sessions in a state, least recently updated first (sessionWatchdog.ts).
    .index("by_state_and_updatedAt", ["state", "updatedAt"])
    // A workspace's sessions by state, oldest started first (sessionCapacity.ts).
    .index("by_organizationId_and_state_and_startedAt", [
      "organizationId",
      "state",
      "startedAt",
    ])
    // Sessions on a repository branch (CI routing, shared branches).
    .index("by_repositoryId_and_branch", ["repositoryId", "branch"]),
  // Failed CI check details per session head commit (githubChecks.ts).
  ciFailures: defineTable({
    sessionId: v.id("sessions"),
    organizationId: v.string(),
    headSha: v.string(),
    // Stable identity of the check run (e.g. its GitHub id).
    checkKey: v.string(),
    checkName: v.string(),
    summary: v.string(),
    annotations: v.array(
      v.object({
        path: v.string(),
        line: v.optional(v.number()),
        message: v.string(),
      })
    ),
    // Last lines of the failed job's log.
    logTail: v.string(),
    fetchedAt: v.number(),
  }).index("by_sessionId_and_headSha", ["sessionId", "headSha"]),
  // A session's open PR watched for review feedback (prFeedback.ts).
  prWatches: defineTable({
    sessionId: v.id("sessions"),
    threadId: v.id("threads"),
    organizationId: v.string(),
    repositoryId: v.id("repositories"),
    prNumber: v.number(),
    state: v.union(v.literal("open"), v.literal("closed")),
    // When the poll sweep next reads the PR.
    nextPollAt: v.number(),
    // Newest feedback item time already seen.
    lastSeenAt: v.optional(v.number()),
    // Sequence of the scheduled delivery flush (an older flush is a no-op).
    flushSeq: v.optional(v.number()),
    // When a review webhook for the PR last arrived.
    webhookSeenAt: v.optional(v.number()),
  })
    .index("by_state_and_nextPollAt", ["state", "nextPollAt"])
    .index("by_repositoryId_and_prNumber", ["repositoryId", "prNumber"])
    .index("by_sessionId", ["sessionId"]),
  // PR reviews and comments routed to the session's thread (prFeedback.ts).
  prFeedbackItems: defineTable({
    sessionId: v.id("sessions"),
    threadId: v.id("threads"),
    organizationId: v.string(),
    prNumber: v.number(),
    // GitHub node or numeric id; dedupes webhook and poll deliveries.
    githubId: v.string(),
    kind: v.union(
      v.literal("review"),
      v.literal("review_comment"),
      v.literal("issue_comment")
    ),
    author: v.string(),
    // GitHub author_association (OWNER, MEMBER, CONTRIBUTOR, NONE, ...).
    association: v.string(),
    // Review state (APPROVED, CHANGES_REQUESTED, COMMENTED); reviews only.
    state: v.optional(v.string()),
    body: v.string(),
    path: v.optional(v.string()),
    line: v.optional(v.number()),
    url: v.string(),
    at: v.number(),
    // When it was delivered to the orchestrator; unset = not yet.
    deliveredAt: v.optional(v.number()),
  })
    .index("by_sessionId_and_at", ["sessionId", "at"])
    .index("by_githubId", ["githubId"]),
  // Replay guard per session, off the session row so a worker flush doesn't
  // re-run every session list. `sessions.lastRunSeq` is the older location.
  sessionRunSeqs: defineTable({
    sessionId: v.id("sessions"),
    seq: v.number(),
  }).index("by_sessionId", ["sessionId"]),
  // A person's messages to a busy session, oldest first: delivered together
  // as its next turn when the current one ends (sessionQueueCore.ts).
  sessionQueue: defineTable({
    organizationId: v.string(),
    threadId: v.id("threads"),
    sessionId: v.id("sessions"),
    /** `user:<id>` of the person who wrote it. */
    authorId: v.string(),
    text: v.string(),
  }).index("by_sessionId", ["sessionId"]),
  sessionItems: defineTable(sessionItemValidator).index(
    "by_sessionId_and_seq",
    ["sessionId", "seq"]
  ),
  sessionChecks: defineTable(sessionCheckFields).index(
    "by_sessionId_and_runKey",
    ["sessionId", "runKey"]
  ),
  // Per-turn orchestrator usage, last TURN_STATS_KEEP per thread
  // (orchestratorStats.ts); for spotting cost regressions, not shown in the UI.
  orchestratorTurnStats: defineTable(orchestratorTurnStatFields).index(
    "by_threadId_and_at",
    ["threadId", "at"]
  ),
  // Month-to-date spend per orchestrator (budgetModel.ts, orchestratorBudget.ts).
  orchestratorSpend: defineTable(orchestratorSpendFields)
    .index("by_orchestratorId_and_month", ["orchestratorId", "month"])
    .index("by_organizationId_and_month", ["organizationId", "month"]),
  // Month-to-date harness usage per run-as member and harness (budgetModel.ts).
  memberSpend: defineTable(memberSpendFields).index(
    "by_organizationId_and_month_and_userId",
    ["organizationId", "month", "userId"]
  ),
  // Tokens and runs per agent per UTC day, and each AI login's plan limits
  // as its provider last reported them (usageModel.ts, Settings > Usage).
  agentUsageDays: defineTable(agentUsageDayFields)
    .index("by_organizationId_and_day", ["organizationId", "day"])
    .index("by_organizationId_and_agentKey_and_day", [
      "organizationId",
      "agentKey",
      "day",
    ]),
  planLimits: defineTable(planLimitFields).index(
    "by_organizationId_and_login",
    ["organizationId", "login"]
  ),
  // What each member owns, their skills, capacity and availability, for
  // routing (memberProfileModel.ts, routingModel.ts). Absent row = empty
  // profile.
  memberProfiles: defineTable(memberProfileFields).index(
    "by_organizationId_and_userId",
    ["organizationId", "userId"]
  ),
  // Files attached to human messages (attachments.ts).
  threadAttachments: defineTable(threadAttachmentFields)
    .index("by_activityId", ["activityId"])
    .index("by_storageId", ["storageId"])
    .index("by_threadId_and_at", ["threadId", "at"])
    .index("by_organizationId_and_at", ["organizationId", "at"]),
  // Upload URLs issued for attachments, until registered or reaped (attachments.ts).
  attachmentUploads: defineTable(attachmentUploadFields)
    .index("by_userId_and_sha256", ["userId", "sha256"])
    .index("by_organizationId", ["organizationId"]),
  orchestratorEvents: defineTable(orchestratorEventFields)
    .index("by_threadId_and_consumedAt_and_at", [
      "threadId",
      "consumedAt",
      "at",
    ])
    .index("by_threadId_and_agentKey_and_consumedAt_and_at", [
      "threadId",
      "agentKey",
      "consumedAt",
      "at",
    ])
    // One kind of one queue: a parked turn's human messages, and whether a
    // thread ever started (threads.ts neverStarted).
    .index("by_threadId_and_agentKey_and_kind_and_consumedAt_and_at", [
      "threadId",
      "agentKey",
      "kind",
      "consumedAt",
      "at",
    ]),
  // Typing presence per (thread, member) (threadPresence.ts).
  threadPresence: defineTable({
    threadId: v.id("threads"),
    organizationId: v.string(),
    userId: v.string(),
    lastTypedAt: v.number(),
    /** When the member's access was last checked (threadPresence.typing). */
    checkedAt: v.optional(v.number()),
  })
    .index("by_threadId_and_userId", ["threadId", "userId"])
    .index("by_threadId_and_lastTypedAt", ["threadId", "lastTypedAt"])
    .index("by_lastTypedAt", ["lastTypedAt"]),
  // Viewing presence per (thread, member): the open thread page's heartbeat
  // (threadPresence.viewing). Inbox delivery skips or pre-reads rows for
  // members viewing the thread (inboxNotify.ts).
  threadViewers: defineTable({
    threadId: v.id("threads"),
    organizationId: v.string(),
    userId: v.string(),
    lastViewedAt: v.number(),
  })
    .index("by_threadId_and_userId", ["threadId", "userId"])
    .index("by_lastViewedAt", ["lastViewedAt"]),
  // One member's own marks on a thread: when they last read it and whether
  // they pinned it in their sidebar (navRecent.ts).
  threadMarks: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    threadId: v.id("threads"),
    /** 0 = pinned before it was ever opened. */
    readAt: v.number(),
    pinnedAt: v.optional(v.number()),
  })
    .index("by_organizationId_and_userId_and_threadId", [
      "organizationId",
      "userId",
      "threadId",
    ])
    .index("by_organizationId_and_userId_and_readAt", [
      "organizationId",
      "userId",
      "readAt",
    ])
    .index("by_organizationId_and_userId_and_pinnedAt", [
      "organizationId",
      "userId",
      "pinnedAt",
    ])
    .index("by_threadId", ["threadId"]),
  // Inbox rows per recipient (inboxModel.ts / inboxNotify.ts / inbox.ts).
  // Native OS notifications queued for the desktop host or a browser tab
  // (desktopNotify.ts).
  desktopNotifications: defineTable(desktopNotificationFields)
    .index("by_deliveredAt_and_createdAt", ["deliveredAt", "createdAt"])
    .index("by_userId_and_deliveredAt_and_createdAt", [
      "userId",
      "deliveredAt",
      "createdAt",
    ])
    .index("by_userId_and_threadId_and_createdAt", [
      "userId",
      "threadId",
      "createdAt",
    ])
    .index("by_userId_and_createdAt", ["userId", "createdAt"]),
  inboxItems: defineTable(inboxItemFields)
    .index("by_organizationId_and_userId_and_archivedAt_and_createdAt", [
      "organizationId",
      "userId",
      "archivedAt",
      "createdAt",
    ])
    .index("by_organizationId_and_userId_and_readAt_and_createdAt", [
      "organizationId",
      "userId",
      "readAt",
      "createdAt",
    ])
    .index("by_orgId_and_userId_and_kind_and_archivedAt_and_createdAt", [
      "organizationId",
      "userId",
      "kind",
      "archivedAt",
      "createdAt",
    ])
    .index("by_orgId_and_userId_and_kind_and_resolvedAt_and_archivedAt", [
      "organizationId",
      "userId",
      "kind",
      "resolvedAt",
      "archivedAt",
    ])
    .index("by_userId_and_activityId", ["userId", "activityId"])
    // A routine's rows (routineNotify.ts: refresh, resolve, delete).
    .index("by_routineId_and_userId", ["routineId", "userId"])
    .index("by_activityId", ["activityId"])
    .index("by_threadId_and_kind_and_resolvedAt", [
      "threadId",
      "kind",
      "resolvedAt",
    ])
    .index("by_userId_and_threadId_and_readAt", [
      "userId",
      "threadId",
      "readAt",
    ])
    .index("by_userId_and_threadId_and_kind_and_resolvedAt_and_archivedAt", [
      "userId",
      "threadId",
      "kind",
      "resolvedAt",
      "archivedAt",
    ])
    // Daily digest: a user's unread rows across workspaces (inboxDigest.ts).
    .index("by_userId_and_readAt_and_createdAt", [
      "userId",
      "readAt",
      "createdAt",
    ]),
  // When each user's last daily digest email went out (inboxDigest.ts).
  inboxDigests: defineTable({
    userId: v.string(),
    lastSentAt: v.number(),
  }).index("by_userId", ["userId"]),
  // Profile pictures uploaded to Convex file storage, one row per user.
  // `userId` is the Better Auth user id (component `user._id`). Rows and files
  // are removed when the avatar is replaced/removed and when the user is
  // deleted (user.onDelete trigger in auth.ts).
  userAvatars: defineTable({
    userId: v.string(),
    /** Absent on `removed` rows only. */
    storageId: v.optional(v.id("_storage")),
    /** Where it came from (profile.ts); absent = uploaded. */
    source: v.optional(pictureSourceValidator),
  }).index("by_userId", ["userId"]),
  // Workspace icons (Convex file storage), one row per workspace. Removed
  // with the icon and when the workspace is deleted (auth.ts hooks).
  workspaceIcons: defineTable({
    organizationId: v.string(),
    /** Absent on `removed` rows only. */
    storageId: v.optional(v.id("_storage")),
    /** Where it came from (profile.ts); absent = uploaded. */
    source: v.optional(pictureSourceValidator),
  }).index("by_organizationId", ["organizationId"]),
  // First-run onboarding of the desktop app (onboarding.ts): one row per
  // user once they finished it.
  userOnboarding: defineTable({
    userId: v.string(),
    completedAt: v.number(),
    /** For their profile only; the account keeps its sign-in address. */
    email: v.optional(v.string()),
    /** The kind of work picked during onboarding (teamTemplateModel.ts). */
    work: v.optional(teamTemplateIdValidator),
    /** More kinds of work picked (each made a team of its own). */
    moreWork: v.optional(v.array(teamTemplateIdValidator)),
    /** "Something else": a sentence Home offers to draft a team for. */
    otherWork: v.optional(v.string()),
    /** The favourite coding agent picked during onboarding. */
    harnessId: v.optional(
      v.union(
        v.literal("claude-code"),
        v.literal("codex"),
        v.literal("github-copilot"),
        v.literal("antigravity"),
        v.literal("gemini-cli")
      )
    ),
  }).index("by_userId", ["userId"]),
  // Per-user preferences + appearance (server source of truth; the web app
  // caches appearance in localStorage only for a flash-free first paint).
  userPreferences: defineTable({
    userId: v.string(),
    ...storedPreferenceFields,
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_notifyDigest", ["notifyDigest"]),
  // Integrations (remote MCP servers) connected in a workspace. `workspace`
  // connections are shared with every member (one per integration);
  // `personal` ones belong to `ownerUserId` (one per user and integration).
  // Safe to return to clients; secrets live in integrationCredentials.
  // Databases on the person's computer that apps read (databases.ts,
  // databaseModel.ts): what the Connect card shows, never a password. The
  // connection details live on the desktop runtime only, encrypted with its
  // CRED_KEY (packages/runtime src/local/databases/store.ts), by this id.
  databaseConnections: defineTable({
    organizationId: v.string(),
    /** What apps' database sources name, e.g. "shop". */
    key: v.string(),
    label: v.string(),
    kind: databaseKindValidator,
    host: v.optional(v.string()),
    port: v.optional(v.number()),
    database: v.optional(v.string()),
    user: v.optional(v.string()),
    file: v.optional(v.string()),
    /** Server version, from the last connect. */
    version: v.optional(v.string()),
    /** The user could change data (Handoff still only reads): suggest a read-only one. */
    canWrite: v.optional(v.boolean()),
    connectedBy: v.string(),
    connectedAt: v.number(),
  }).index("by_organizationId_and_key", ["organizationId", "key"]),
  // How often an app's database sources read again while it's open, as the
  // person set it (the definition's refresh_seconds otherwise).
  appDataSettings: defineTable({
    artifactId: v.id("artifacts"),
    refreshSeconds: v.number(),
  }).index("by_artifactId", ["artifactId"]),
  integrationConnections: defineTable({
    organizationId: v.string(),
    integrationId: v.string(),
    scope: integrationScopeValidator,
    ownerUserId: v.optional(v.string()),
    connectedBy: v.string(),
    account: v.object({ name: v.string(), email: v.optional(v.string()) }),
    authKind: v.union(v.literal("oauth"), v.literal("api-key")),
    disabledTools: v.array(v.string()),
    health: v.union(v.literal("healthy"), v.literal("auth-expired")),
    connectedAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    // From the last tool discovery (integrationToolCache); absent until then.
    toolCount: v.optional(v.number()),
    readOnlyCount: v.optional(v.number()),
    // "Start read-only": turn off every write tool once the real list is known.
    applyReadOnly: v.optional(v.boolean()),
    // Why the last tool discovery failed (cleared when one succeeds).
    toolsError: v.optional(v.string()),
  })
    .index("by_organizationId_and_scope_and_integrationId", [
      "organizationId",
      "scope",
      "integrationId",
    ])
    .index("by_organizationId_and_ownerUserId_and_integrationId", [
      "organizationId",
      "ownerUserId",
      "integrationId",
    ]),
  // Encrypted tokens for a connection (integrationCrypto.ts, "v1:iv:ct").
  // Never read by public queries.
  integrationCredentials: defineTable({
    connectionId: v.id("integrationConnections"),
    accessTokenEnc: v.string(),
    refreshTokenEnc: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    // RFC 8707 resource indicator the tokens were issued for.
    resource: v.string(),
    // Authorization server (issuer) and client the tokens were issued to.
    issuer: v.optional(v.string()),
    oauthClientId: v.optional(v.string()),
    keyVersion: v.number(),
  }).index("by_connectionId", ["connectionId"]),
  // Dynamic Client Registration results, reused per authorization server.
  integrationOAuthClients: defineTable({
    issuer: v.string(),
    redirectUri: v.string(),
    clientId: v.string(),
    clientSecretEnc: v.optional(v.string()),
    clientSecretExpiresAt: v.optional(v.number()),
    tokenEndpointAuthMethod: v.optional(v.string()),
    registeredAt: v.number(),
  }).index("by_issuer_and_redirectUri", ["issuer", "redirectUri"]),
  // In-flight OAuth sign-ins (state + PKCE verifier), short-lived.
  integrationAuthRequests: defineTable({
    state: v.string(),
    codeVerifierEnc: v.string(),
    organizationId: v.string(),
    userId: v.string(),
    integrationId: v.string(),
    scope: integrationScopeValidator,
    disabledTools: v.array(v.string()),
    accountName: v.string(),
    readOnly: v.optional(v.boolean()),
    issuer: v.string(),
    // Protected resource metadata `resource` (absent when the server has none).
    resource: v.optional(v.string()),
    clientId: v.string(),
    redirectUri: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("done"),
      v.literal("error")
    ),
    error: v.optional(v.string()),
    // Why it ended in "error" (the UI picks its state from this).
    reason: v.optional(authFailureReasonValidator),
    connectionId: v.optional(v.id("integrationConnections")),
    // A customer inbox sign-in (Gmail, customerInbox.ts): the connection
    // it finishes, instead of an MCP integration.
    customerConnectionId: v.optional(v.id("customerConnections")),
    expiresAt: v.number(),
  }).index("by_state", ["state"]),
  // Tools a connection's server actually lists (tools/list), refreshed by
  // integrationTools.verifyConnection. One row per connection.
  integrationToolCache: defineTable({
    connectionId: v.id("integrationConnections"),
    tools: v.array(
      v.object({
        name: v.string(),
        title: v.optional(v.string()),
        description: v.optional(v.string()),
        // MCP annotations.readOnlyHint (absent when the server doesn't say).
        readOnly: v.optional(v.boolean()),
      })
    ),
    fetchedAt: v.number(),
  }).index("by_connectionId", ["connectionId"]),
  // [orchestrator MCP] Each cached tool's input schema (JSON string, clipped)
  // and annotations, for the orchestrator's MCP tool bridge (mcpToolSchemas.ts).
  integrationToolSchemas: defineTable({
    connectionId: v.id("integrationConnections"),
    name: v.string(),
    inputSchema: v.string(),
    readOnly: v.optional(v.boolean()),
    destructive: v.optional(v.boolean()),
    fetchedAt: v.number(),
  }).index("by_connectionId_and_name", ["connectionId", "name"]),
  // Coding harness connections (Claude, GitHub Copilot, Cursor; Codex on the
  // desktop app only): one per workspace + harness, the row with `userId: "workspace"`
  // and `scope: "workspace"`, used by every run (runAs.ts). Rows with a
  // member's user id are from before and are moved over by
  // harnessMigration.ts. Metadata only: the token is encrypted in the runtime
  // Worker's vault (`${orgId}:workspace`), never in Convex.
  harnessConnections: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    harnessId: harnessIdValidator,
    status: connectionStatusValidator,
    accountEmail: v.optional(v.string()),
    // Account name when there is no email (e.g. the GitHub login).
    accountLabel: v.optional(v.string()),
    plan: v.optional(v.string()),
    connectedAt: v.number(),
    lastCheckedAt: v.number(),
    health: connectionHealthValidator,
    // Claude only: `full` = the claude.ai login (worker turns and Remote
    // Control); absent or `legacy` = a setup-token from before (turns
    // only; reconnect once to enable Remote Control).
    credentialKind: v.optional(v.union(v.literal("full"), v.literal("legacy"))),
    /** Claude only: the login is dead; sign in again. */
    needsReconnect: v.optional(v.boolean()),
    /** Catalog model new worker runs on this harness use when the role picks "Default model". */
    defaultModelId: v.optional(v.string()),
    /** `workspace`: the workspace's connection; absent = a member's own (legacy). */
    scope: v.optional(v.literal("workspace")),
    /** Unused (the removed "Always use the workspace key"); kept for old rows. */
    preferred: v.optional(v.boolean()),
    /** The member who connected or last replaced the workspace connection. */
    addedByUserId: v.optional(v.string()),
    /**
     * `host`: the desktop app found this login on the user's computer
     * (Claude Code / Codex / GitHub Copilot signed in in a terminal);
     * nothing is stored in Handoff.
     */
    source: v.optional(v.literal("host")),
  }).index("by_organizationId_and_userId_and_harnessId", [
    "organizationId",
    "userId",
    "harnessId",
  ]),
  // Run slots per workspace and harness (sessionCapacity.ts): the
  // concurrency cap and the usage-limit backoff.
  harnessCapacity: defineTable({
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    // Concurrent runs allowed; unset = the default cap.
    maxConcurrent: v.optional(v.number()),
    // No new runs until then (the plan's usage limit resets).
    limitedUntil: v.optional(v.number()),
    // When the usage limit was last hit.
    limitHitAt: v.optional(v.number()),
    // Probe runs tried since the limit was hit.
    probeAttempt: v.optional(v.number()),
    // When `runSlots` were first built from the sessions (the first claim or
    // drain); unset = not yet.
    slotsSyncedAt: v.optional(v.number()),
  }).index("by_organizationId_and_harnessId", ["organizationId", "harnessId"]),
  // One row per session holding a run slot (sessionCapacity.ts): claiming a
  // run counts these instead of reading every running session, which the
  // runs' own progress writes keep changing (OCC retries under load).
  runSlots: defineTable({
    organizationId: v.string(),
    harnessId: harnessIdValidator,
    sessionId: v.id("sessions"),
  })
    .index("by_organizationId_and_harnessId", ["organizationId", "harnessId"])
    .index("by_sessionId", ["sessionId"]),
  // In-flight Claude `setup-token` sign-ins driven by the Worker's LoginSession DO (the
  // document id is the Worker's attemptId). Short-lived: expired by a
  // scheduled function and deleted an hour after they end.
  harnessLoginAttempts: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    harnessId: harnessIdValidator,
    /** Absent = `setup-token`; `remote-control` = full claude.ai login. */
    mode: v.optional(loginModeValidator),
    status: attemptStatusValidator,
    verificationUrl: v.optional(v.string()),
    userCode: v.optional(v.string()),
    authorizeUrl: v.optional(v.string()),
    expiresAt: v.number(),
    error: v.optional(attemptErrorValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_userId_and_harnessId", [
    "organizationId",
    "userId",
    "harnessId",
  ]),
  // A member's full claude.ai login for "Continue in Claude" (Remote
  // Control), stored encrypted in the runtime vault (separate from the
  // `claude-code` setup-token workers use). Metadata only: no tokens.
  remoteControlLogins: defineTable({
    organizationId: v.string(),
    userId: v.string(),
    status: v.union(v.literal("connected"), v.literal("disconnected")),
    subscriptionType: v.optional(v.string()),
    /** Refresh token expiry (ms), when the CLI recorded one. */
    expiresAt: v.optional(v.number()),
    /**
     * A Remote Control run may have rotated the login and it couldn't be
     * read back: sign in again before the next one.
     */
    needsReconnect: v.optional(v.boolean()),
    connectedAt: v.number(),
    updatedAt: v.number(),
  }).index("by_organizationId_and_userId", ["organizationId", "userId"]),
  // The team (docs/team-data-model.md): one lead orchestrator per workspace
  // plus specialists, each with its agent roles and routing rules. Field
  // validators live in teamModel.ts.
  orchestrators: defineTable(orchestratorFields)
    .index("by_organizationId_and_slug", ["organizationId", "slug"])
    .index("by_organizationId_and_archivedAt_and_position", [
      "organizationId",
      "archivedAt",
      "position",
    ])
    .index("by_organizationId_and_isLead", ["organizationId", "isLead"])
    .index("by_parentOrchestratorId", ["parentOrchestratorId"]),
  agentRoles: defineTable(agentRoleFields)
    .index("by_organizationId_and_slug", ["organizationId", "slug"])
    .index("by_organizationId_and_archivedAt", ["organizationId", "archivedAt"])
    .index("by_orchestratorId_and_archivedAt", [
      "orchestratorId",
      "archivedAt",
    ]),
  orchestratorRules: defineTable(orchestratorRuleFields)
    .index("by_orchestratorId_and_position", ["orchestratorId", "position"])
    .index("by_organizationId_and_source_and_enabled", [
      "organizationId",
      "source",
      "enabled",
    ])
    .index("by_routeToOrchestratorId", ["routeToOrchestratorId"])
    .index("by_assignRoleId", ["assignRoleId"]),
  // Orchestrator memory and skills (memoryModel.ts, orchestratorMemory.ts):
  // facts, lessons and skills an orchestrator keeps and refines, and the
  // post-thread reflections that write some of them.
  orchestratorMemories: defineTable(orchestratorMemoryFields)
    .index("by_organizationId_and_archived_and_kind_and_updatedAt", [
      "organizationId",
      "archived",
      "kind",
      "updatedAt",
    ])
    .index("by_organizationId_and_archived_and_pinned", [
      "organizationId",
      "archived",
      "pinned",
    ])
    .index("by_organizationId_and_kind_and_key", [
      "organizationId",
      "kind",
      "key",
    ])
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["organizationId", "archived", "kind"],
    }),
  orchestratorReflections: defineTable(orchestratorReflectionFields)
    .index("by_orchestratorId_and_at", ["orchestratorId", "at"])
    .index("by_threadId_and_at", ["threadId", "at"]),
  // Agent Skills from the skills.sh marketplace (skillModel.ts, skills.ts):
  // the skill folders a workspace installed, which roles and orchestrators
  // have them, and cached catalog searches.
  skillPackages: defineTable(skillPackageFields).index(
    "by_organizationId_and_skillId",
    ["organizationId", "skillId"]
  ),
  skillFiles: defineTable(skillFilesFields)
    .index("by_packageId", ["packageId"])
    .index("by_organizationId", ["organizationId"]),
  skillInstalls: defineTable(skillInstallFields)
    .index("by_organizationId", ["organizationId"])
    .index("by_packageId", ["packageId"])
    .index("by_roleId", ["roleId"])
    .index("by_orchestratorId", ["orchestratorId"]),
  skillDescriptionCache: defineTable(skillDescriptionCacheFields)
    .index("by_skillId", ["skillId"])
    .index("by_fetchedAt", ["fetchedAt"]),
  skillCatalogCache: defineTable(skillCatalogCacheFields)
    .index("by_key", ["key"])
    .index("by_fetchedAt", ["fetchedAt"]),
  // An agent's brain as files (agentFileModel.ts, agentFiles.ts): MEMORY.md
  // and USER.md, every change with its before/after and undo, and removed
  // skills' folders kept for undo.
  agentFiles: defineTable(agentFileFields)
    .index("by_ownerId_and_path", ["ownerId", "path"])
    .index("by_organizationId", ["organizationId"]),
  agentFileChanges: defineTable(agentFileChangeFields)
    .index("by_organizationId", ["organizationId"])
    .index("by_ownerId", ["ownerId"])
    .index("by_teamId", ["teamId"])
    .index("by_activityId", ["activityId"])
    .index("by_sessionId", ["sessionId"]),
  agentFileSnapshots: defineTable(agentFileSnapshotFields).index(
    "by_organizationId",
    ["organizationId"]
  ),
  // What agents remember (agentMemoryModel.ts, agentMemories.ts): short
  // facts and preferences, an agent role's own or its team's; changes go
  // into agentFileChanges with Undo.
  agentMemories: defineTable(agentMemoryFields)
    .index("by_roleId_and_deletedAt", ["roleId", "deletedAt"])
    .index("by_teamId_and_scope_and_deletedAt", [
      "teamId",
      "scope",
      "deletedAt",
    ])
    .index("by_organizationId", ["organizationId"]),
  // GitHub App installations, setup state and workspace repositories (githubModel.ts).
  githubInstallations: defineTable(githubInstallationFields)
    .index("by_organizationId_and_installationId", [
      "organizationId",
      "installationId",
    ])
    // GitHub App webhook deliveries name the installation (/signals/github).
    .index("by_installationId", ["installationId"]),
  githubSetupRequests: defineTable(githubSetupRequestFields).index("by_state", [
    "state",
  ]),
  repositories: defineTable(repositoryFields)
    .index("by_organizationId_and_githubRepoId", [
      "organizationId",
      "githubRepoId",
    ])
    .index("by_installationId", ["installationId"]),
  repositorySecrets: defineTable(repositorySecretFields)
    .index("by_repositoryId_and_name", ["repositoryId", "name"])
    .index("by_organizationId", ["organizationId"]),
  repositoryPreps: defineTable(repositoryPrepFields)
    .index("by_repositoryId", ["repositoryId"])
    .index("by_prepId", ["prepId"]),
  // Signals (docs/signals-design.md, signalModel.ts): sources that deliver
  // events (webhooks, vendors), their encrypted secrets, the append-only
  // delivery log (7 days) and the grouped signals routing decides on.
  signalSources: defineTable(signalSourceFields)
    .index("by_publicId", ["publicId"])
    .index("by_organizationId_and_kind", ["organizationId", "kind"]),
  signalSourceSecrets: defineTable(signalSourceSecretFields).index(
    "by_sourceId",
    ["sourceId"]
  ),
  signalEvents: defineTable(signalEventFields)
    .index("by_sourceId_and_deliveryId", ["sourceId", "deliveryId"])
    .index("by_signalId_and_receivedAt", ["signalId", "receivedAt"])
    .index("by_receivedAt", ["receivedAt"]),
  signals: defineTable(signalFields)
    .index("by_sourceId_and_fingerprint", ["sourceId", "fingerprint"])
    .index("by_organizationId_and_lastSeenAt", ["organizationId", "lastSeenAt"])
    .index("by_organizationId_and_status_and_lastSeenAt", [
      "organizationId",
      "status",
      "lastSeenAt",
    ])
    .index("by_organizationId_and_source_and_lastSeenAt", [
      "organizationId",
      "source",
      "lastSeenAt",
    ])
    .index("by_organizationId_and_dispatch", ["organizationId", "dispatch"])
    // Retention sweeps closed (resolved/ignored) signals by age.
    .index("by_status_and_lastSeenAt", ["status", "lastSeenAt"]),
  // ---- Customer inbox (docs/inbox-connectors.md, customerInbox.ts) ----------
  // A workspace's Gmail, WhatsApp Business or Instagram account agents read
  // and answer from. Safe fields only; credentials are in customerSecrets.
  customerConnections: defineTable({
    organizationId: v.string(),
    provider: inboxProviderValidator,
    connectedBy: v.string(),
    account: v.object({
      name: v.string(),
      address: v.string(),
      externalId: v.optional(v.string()),
    }),
    status: inboxConnectionStatusValidator,
    /** Why it's in `error` / `auth-expired`, in plain words. */
    error: v.optional(v.string()),
    /** Open a task and draft a reply when a message arrives. */
    autoDraft: v.boolean(),
    /** The webhook path segment (WhatsApp): /customer-inbox/whatsapp/<publicId>. */
    publicId: v.string(),
    syncState: inboxSyncStateValidator,
    /** When the sync sweep next polls it (polling connections). */
    nextSyncAt: v.number(),
    syncFailures: v.number(),
    lastSyncAt: v.optional(v.number()),
    /** Polls ask for what changed after this time (ms). */
    syncedUntil: v.optional(v.number()),
    connectedAt: v.number(),
  })
    .index("by_organizationId_and_provider", ["organizationId", "provider"])
    .index("by_publicId", ["publicId"])
    .index("by_syncState_and_nextSyncAt", ["syncState", "nextSyncAt"]),
  // A connection's credentials: one encrypted JSON blob
  // (integrationCrypto.ts). Read only inside actions; never returned by a
  // public function or put in a prompt.
  customerSecrets: defineTable({
    connectionId: v.id("customerConnections"),
    secretsEnc: v.string(),
    keyVersion: v.number(),
  }).index("by_connectionId", ["connectionId"]),
  customerConversations: defineTable({
    organizationId: v.string(),
    connectionId: v.id("customerConnections"),
    provider: inboxProviderValidator,
    /** The provider's id: Gmail thread, WhatsApp wa_id, Instagram conversation. */
    externalId: v.string(),
    contact: inboxContactValidator,
    subject: v.optional(v.string()),
    preview: v.string(),
    lastMessageAt: v.number(),
    lastInboundAt: v.optional(v.number()),
    /** Gmail: the last inbound Message-ID (a reply's threading headers). */
    replyRef: v.optional(v.string()),
    /** Changes whenever the provider's copy does (skip unchanged ones). */
    version: v.optional(v.string()),
    unread: v.number(),
    /** New inbound messages an agent hasn't been handed yet. */
    needsAgent: v.boolean(),
    /** The task an agent answers it in. */
    threadId: v.optional(v.id("threads")),
  })
    .index("by_connectionId_and_externalId", ["connectionId", "externalId"])
    .index("by_connectionId_and_needsAgent", ["connectionId", "needsAgent"])
    .index("by_organizationId_and_lastMessageAt", [
      "organizationId",
      "lastMessageAt",
    ])
    .index("by_threadId", ["threadId"]),
  customerMessages: defineTable({
    organizationId: v.string(),
    conversationId: v.id("customerConversations"),
    externalId: v.string(),
    direction: inboxDirectionValidator,
    from: v.object({ name: v.string(), handle: v.string() }),
    text: v.string(),
    sentAt: v.number(),
    /** An outbound message Handoff sent: the approved draft. */
    draftId: v.optional(v.id("customerDrafts")),
  })
    .index("by_conversationId_and_sentAt", ["conversationId", "sentAt"])
    .index("by_conversationId_and_externalId", [
      "conversationId",
      "externalId",
    ]),
  // A reply an agent wrote. Immutable once written: a change is a new
  // draft, so a person's yes (the approval's contentHash) covers exactly
  // the text and recipient they saw (customerInboxModel.sendGate).
  customerDrafts: defineTable({
    organizationId: v.string(),
    connectionId: v.id("customerConnections"),
    conversationId: v.id("customerConversations"),
    threadId: v.id("threads"),
    authorKey: v.string(),
    text: v.string(),
    /** The recipient at draft time (contact.replyTo). */
    replyTo: v.string(),
    contentHash: v.string(),
    status: inboxDraftStatusValidator,
    approvalId: v.optional(v.id("threadActivities")),
    createdAt: v.number(),
    sentAt: v.optional(v.number()),
    sentExternalId: v.optional(v.string()),
    error: v.optional(v.string()),
  })
    .index("by_conversationId_and_createdAt", ["conversationId", "createdAt"])
    .index("by_approvalId", ["approvalId"]),
});
