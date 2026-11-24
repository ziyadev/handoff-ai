/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agentActivity from "../agentActivity.js";
import type * as agentLive from "../agentLive.js";
import type * as agentRoles from "../agentRoles.js";
import type * as apiTokenModel from "../apiTokenModel.js";
import type * as apiTokens from "../apiTokens.js";
import type * as attachmentModel from "../attachmentModel.js";
import type * as attachments from "../attachments.js";
import type * as auditLog from "../auditLog.js";
import type * as auditModel from "../auditModel.js";
import type * as auth from "../auth.js";
import type * as avatars from "../avatars.js";
import type * as baseHealth from "../baseHealth.js";
import type * as budgetModel from "../budgetModel.js";
import type * as ciRules from "../ciRules.js";
import type * as containerSizes from "../containerSizes.js";
import type * as crons from "../crons.js";
import type * as devSeed from "../devSeed.js";
import type * as email from "../email.js";
import type * as github from "../github.js";
import type * as githubApp from "../githubApp.js";
import type * as githubChecks from "../githubChecks.js";
import type * as githubCleanup from "../githubCleanup.js";
import type * as githubModel from "../githubModel.js";
import type * as handoffTools_actor from "../handoffTools/actor.js";
import type * as handoffTools_call from "../handoffTools/call.js";
import type * as handoffTools_define from "../handoffTools/define.js";
import type * as handoffTools_index from "../handoffTools/index.js";
import type * as handoffTools_internals from "../handoffTools/internals.js";
import type * as handoffTools_orchestrators from "../handoffTools/orchestrators.js";
import type * as handoffTools_refs from "../handoffTools/refs.js";
import type * as handoffTools_repositories from "../handoffTools/repositories.js";
import type * as handoffTools_roles from "../handoffTools/roles.js";
import type * as handoffTools_rules from "../handoffTools/rules.js";
import type * as handoffTools_schemas from "../handoffTools/schemas.js";
import type * as handoffTools_signalSources from "../handoffTools/signalSources.js";
import type * as handoffTools_signals from "../handoffTools/signals.js";
import type * as handoffTools_table from "../handoffTools/table.js";
import type * as handoffTools_threadPlanning from "../handoffTools/threadPlanning.js";
import type * as handoffTools_threads from "../handoffTools/threads.js";
import type * as handoffTools_types from "../handoffTools/types.js";
import type * as handoffTools_worker from "../handoffTools/worker.js";
import type * as handoffTools_workspace from "../handoffTools/workspace.js";
import type * as harnessCallback from "../harnessCallback.js";
import type * as harnessCleanup from "../harnessCleanup.js";
import type * as harnessDefaultModel from "../harnessDefaultModel.js";
import type * as harnessMigration from "../harnessMigration.js";
import type * as harnessModels from "../harnessModels.js";
import type * as harnessProtocol from "../harnessProtocol.js";
import type * as harnessWorker from "../harnessWorker.js";
import type * as harnesses from "../harnesses.js";
import type * as historySeed from "../historySeed.js";
import type * as home from "../home.js";
import type * as homeModel from "../homeModel.js";
import type * as http from "../http.js";
import type * as inbox from "../inbox.js";
import type * as inboxDigest from "../inboxDigest.js";
import type * as inboxEscalation from "../inboxEscalation.js";
import type * as inboxModel from "../inboxModel.js";
import type * as inboxNotify from "../inboxNotify.js";
import type * as integrationCleanup from "../integrationCleanup.js";
import type * as integrationCrypto from "../integrationCrypto.js";
import type * as integrationOAuth from "../integrationOAuth.js";
import type * as integrationProviders from "../integrationProviders.js";
import type * as integrationTokens from "../integrationTokens.js";
import type * as integrationTools from "../integrationTools.js";
import type * as integrations from "../integrations.js";
import type * as mcpCommandTools from "../mcpCommandTools.js";
import type * as mcpGrants from "../mcpGrants.js";
import type * as mcpServer from "../mcpServer.js";
import type * as mcpToolSchemas from "../mcpToolSchemas.js";
import type * as memberProfileModel from "../memberProfileModel.js";
import type * as memberProfiles from "../memberProfiles.js";
import type * as memberSpend from "../memberSpend.js";
import type * as mergeSafety from "../mergeSafety.js";
import type * as migrations from "../migrations.js";
import type * as orchestratorAgent from "../orchestratorAgent.js";
import type * as orchestratorBudget from "../orchestratorBudget.js";
import type * as orchestratorCiTools from "../orchestratorCiTools.js";
import type * as orchestratorContext from "../orchestratorContext.js";
import type * as orchestratorDecisions from "../orchestratorDecisions.js";
import type * as orchestratorGitTools from "../orchestratorGitTools.js";
import type * as orchestratorHandoff from "../orchestratorHandoff.js";
import type * as orchestratorHistory from "../orchestratorHistory.js";
import type * as orchestratorInspectTools from "../orchestratorInspectTools.js";
import type * as orchestratorLive from "../orchestratorLive.js";
import type * as orchestratorMcp from "../orchestratorMcp.js";
import type * as orchestratorMerge from "../orchestratorMerge.js";
import type * as orchestratorModels from "../orchestratorModels.js";
import type * as orchestratorParked from "../orchestratorParked.js";
import type * as orchestratorPlanning from "../orchestratorPlanning.js";
import type * as orchestratorPrompt from "../orchestratorPrompt.js";
import type * as orchestratorReviewTools from "../orchestratorReviewTools.js";
import type * as orchestratorRuntime from "../orchestratorRuntime.js";
import type * as orchestratorStats from "../orchestratorStats.js";
import type * as orchestratorThreads from "../orchestratorThreads.js";
import type * as orchestratorTools from "../orchestratorTools.js";
import type * as orchestratorWake from "../orchestratorWake.js";
import type * as orchestrators from "../orchestrators.js";
import type * as permissions from "../permissions.js";
import type * as prFeedback from "../prFeedback.js";
import type * as preferenceFields from "../preferenceFields.js";
import type * as preferences from "../preferences.js";
import type * as profile from "../profile.js";
import type * as ratelimits from "../ratelimits.js";
import type * as repoPrep from "../repoPrep.js";
import type * as repoPrepProtocol from "../repoPrepProtocol.js";
import type * as repoSecretScope from "../repoSecretScope.js";
import type * as repositories from "../repositories.js";
import type * as retention from "../retention.js";
import type * as roleLook from "../roleLook.js";
import type * as routineCleanup from "../routineCleanup.js";
import type * as routineModel from "../routineModel.js";
import type * as routineNotify from "../routineNotify.js";
import type * as routineSchedule from "../routineSchedule.js";
import type * as routines from "../routines.js";
import type * as routingModel from "../routingModel.js";
import type * as runAs from "../runAs.js";
import type * as runProtocol from "../runProtocol.js";
import type * as sessionBrief from "../sessionBrief.js";
import type * as sessionCapacity from "../sessionCapacity.js";
import type * as sessionGit from "../sessionGit.js";
import type * as sessionWatchdog from "../sessionWatchdog.js";
import type * as sessions from "../sessions.js";
import type * as signalAccess from "../signalAccess.js";
import type * as signalCleanup from "../signalCleanup.js";
import type * as signalIngest from "../signalIngest.js";
import type * as signalMatch from "../signalMatch.js";
import type * as signalModel from "../signalModel.js";
import type * as signalSources from "../signalSources.js";
import type * as signalVendors_devSeed from "../signalVendors/devSeed.js";
import type * as signalVendors_github from "../signalVendors/github.js";
import type * as signalVendors_grafana from "../signalVendors/grafana.js";
import type * as signalVendors_index from "../signalVendors/index.js";
import type * as signalVendors_linear from "../signalVendors/linear.js";
import type * as signalVendors_linearSetup from "../signalVendors/linearSetup.js";
import type * as signalVendors_normalize from "../signalVendors/normalize.js";
import type * as signalVendors_posthog from "../signalVendors/posthog.js";
import type * as signalVendors_posthogSetup from "../signalVendors/posthogSetup.js";
import type * as signalVendors_sentry from "../signalVendors/sentry.js";
import type * as signalVendors_shared from "../signalVendors/shared.js";
import type * as signalVendors_types from "../signalVendors/types.js";
import type * as signalVendors_vercel from "../signalVendors/vercel.js";
import type * as signalVendors_vercelSetup from "../signalVendors/vercelSetup.js";
import type * as signalVendors_webhook from "../signalVendors/webhook.js";
import type * as signals from "../signals.js";
import type * as teamAccess from "../teamAccess.js";
import type * as teamActivity from "../teamActivity.js";
import type * as teamCleanup from "../teamCleanup.js";
import type * as teamModel from "../teamModel.js";
import type * as teamSeed from "../teamSeed.js";
import type * as teamWorkload from "../teamWorkload.js";
import type * as threadAccess from "../threadAccess.js";
import type * as threadAssign from "../threadAssign.js";
import type * as threadAttention from "../threadAttention.js";
import type * as threadBoard from "../threadBoard.js";
import type * as threadCi from "../threadCi.js";
import type * as threadCiPoll from "../threadCiPoll.js";
import type * as threadCleanup from "../threadCleanup.js";
import type * as threadCore from "../threadCore.js";
import type * as threadDispatch from "../threadDispatch.js";
import type * as threadLinkParse from "../threadLinkParse.js";
import type * as threadModel from "../threadModel.js";
import type * as threadOps from "../threadOps.js";
import type * as threadPermissions from "../threadPermissions.js";
import type * as threadPlanning from "../threadPlanning.js";
import type * as threadPresence from "../threadPresence.js";
import type * as threadRoleOverrides from "../threadRoleOverrides.js";
import type * as threadRuns from "../threadRuns.js";
import type * as threadSchedule from "../threadSchedule.js";
import type * as threadSearch from "../threadSearch.js";
import type * as threadStall from "../threadStall.js";
import type * as threadSummaries from "../threadSummaries.js";
import type * as threadTodoModel from "../threadTodoModel.js";
import type * as threadTodos from "../threadTodos.js";
import type * as threads from "../threads.js";
import type * as untrusted from "../untrusted.js";
import type * as workerMcp from "../workerMcp.js";
import type * as workerReportModel from "../workerReportModel.js";
import type * as workerReports from "../workerReports.js";
import type * as workspaces from "../workspaces.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agentActivity: typeof agentActivity;
  agentLive: typeof agentLive;
  agentRoles: typeof agentRoles;
  apiTokenModel: typeof apiTokenModel;
  apiTokens: typeof apiTokens;
  attachmentModel: typeof attachmentModel;
  attachments: typeof attachments;
  auditLog: typeof auditLog;
  auditModel: typeof auditModel;
  auth: typeof auth;
  avatars: typeof avatars;
  baseHealth: typeof baseHealth;
  budgetModel: typeof budgetModel;
  ciRules: typeof ciRules;
  containerSizes: typeof containerSizes;
  crons: typeof crons;
  devSeed: typeof devSeed;
  email: typeof email;
  github: typeof github;
  githubApp: typeof githubApp;
  githubChecks: typeof githubChecks;
  githubCleanup: typeof githubCleanup;
  githubModel: typeof githubModel;
  "handoffTools/actor": typeof handoffTools_actor;
  "handoffTools/call": typeof handoffTools_call;
  "handoffTools/define": typeof handoffTools_define;
  "handoffTools/index": typeof handoffTools_index;
  "handoffTools/internals": typeof handoffTools_internals;
  "handoffTools/orchestrators": typeof handoffTools_orchestrators;
  "handoffTools/refs": typeof handoffTools_refs;
  "handoffTools/repositories": typeof handoffTools_repositories;
  "handoffTools/roles": typeof handoffTools_roles;
  "handoffTools/rules": typeof handoffTools_rules;
  "handoffTools/schemas": typeof handoffTools_schemas;
  "handoffTools/signalSources": typeof handoffTools_signalSources;
  "handoffTools/signals": typeof handoffTools_signals;
  "handoffTools/table": typeof handoffTools_table;
  "handoffTools/threadPlanning": typeof handoffTools_threadPlanning;
  "handoffTools/threads": typeof handoffTools_threads;
  "handoffTools/types": typeof handoffTools_types;
  "handoffTools/worker": typeof handoffTools_worker;
  "handoffTools/workspace": typeof handoffTools_workspace;
  harnessCallback: typeof harnessCallback;
  harnessCleanup: typeof harnessCleanup;
  harnessDefaultModel: typeof harnessDefaultModel;
  harnessMigration: typeof harnessMigration;
  harnessModels: typeof harnessModels;
  harnessProtocol: typeof harnessProtocol;
  harnessWorker: typeof harnessWorker;
  harnesses: typeof harnesses;
  historySeed: typeof historySeed;
  home: typeof home;
  homeModel: typeof homeModel;
  http: typeof http;
  inbox: typeof inbox;
  inboxDigest: typeof inboxDigest;
  inboxEscalation: typeof inboxEscalation;
  inboxModel: typeof inboxModel;
  inboxNotify: typeof inboxNotify;
  integrationCleanup: typeof integrationCleanup;
  integrationCrypto: typeof integrationCrypto;
  integrationOAuth: typeof integrationOAuth;
  integrationProviders: typeof integrationProviders;
  integrationTokens: typeof integrationTokens;
  integrationTools: typeof integrationTools;
  integrations: typeof integrations;
  mcpCommandTools: typeof mcpCommandTools;
  mcpGrants: typeof mcpGrants;
  mcpServer: typeof mcpServer;
  mcpToolSchemas: typeof mcpToolSchemas;
  memberProfileModel: typeof memberProfileModel;
  memberProfiles: typeof memberProfiles;
  memberSpend: typeof memberSpend;
  mergeSafety: typeof mergeSafety;
  migrations: typeof migrations;
  orchestratorAgent: typeof orchestratorAgent;
  orchestratorBudget: typeof orchestratorBudget;
  orchestratorCiTools: typeof orchestratorCiTools;
  orchestratorContext: typeof orchestratorContext;
  orchestratorDecisions: typeof orchestratorDecisions;
  orchestratorGitTools: typeof orchestratorGitTools;
  orchestratorHandoff: typeof orchestratorHandoff;
  orchestratorHistory: typeof orchestratorHistory;
  orchestratorInspectTools: typeof orchestratorInspectTools;
  orchestratorLive: typeof orchestratorLive;
  orchestratorMcp: typeof orchestratorMcp;
  orchestratorMerge: typeof orchestratorMerge;
  orchestratorModels: typeof orchestratorModels;
  orchestratorParked: typeof orchestratorParked;
  orchestratorPlanning: typeof orchestratorPlanning;
  orchestratorPrompt: typeof orchestratorPrompt;
  orchestratorReviewTools: typeof orchestratorReviewTools;
  orchestratorRuntime: typeof orchestratorRuntime;
  orchestratorStats: typeof orchestratorStats;
  orchestratorThreads: typeof orchestratorThreads;
  orchestratorTools: typeof orchestratorTools;
  orchestratorWake: typeof orchestratorWake;
  orchestrators: typeof orchestrators;
  permissions: typeof permissions;
  prFeedback: typeof prFeedback;
  preferenceFields: typeof preferenceFields;
  preferences: typeof preferences;
  profile: typeof profile;
  ratelimits: typeof ratelimits;
  repoPrep: typeof repoPrep;
  repoPrepProtocol: typeof repoPrepProtocol;
  repoSecretScope: typeof repoSecretScope;
  repositories: typeof repositories;
  retention: typeof retention;
  roleLook: typeof roleLook;
  routineCleanup: typeof routineCleanup;
  routineModel: typeof routineModel;
  routineNotify: typeof routineNotify;
  routineSchedule: typeof routineSchedule;
  routines: typeof routines;
  routingModel: typeof routingModel;
  runAs: typeof runAs;
  runProtocol: typeof runProtocol;
  sessionBrief: typeof sessionBrief;
  sessionCapacity: typeof sessionCapacity;
  sessionGit: typeof sessionGit;
  sessionWatchdog: typeof sessionWatchdog;
  sessions: typeof sessions;
  signalAccess: typeof signalAccess;
  signalCleanup: typeof signalCleanup;
  signalIngest: typeof signalIngest;
  signalMatch: typeof signalMatch;
  signalModel: typeof signalModel;
  signalSources: typeof signalSources;
  "signalVendors/devSeed": typeof signalVendors_devSeed;
  "signalVendors/github": typeof signalVendors_github;
  "signalVendors/grafana": typeof signalVendors_grafana;
  "signalVendors/index": typeof signalVendors_index;
  "signalVendors/linear": typeof signalVendors_linear;
  "signalVendors/linearSetup": typeof signalVendors_linearSetup;
  "signalVendors/normalize": typeof signalVendors_normalize;
  "signalVendors/posthog": typeof signalVendors_posthog;
  "signalVendors/posthogSetup": typeof signalVendors_posthogSetup;
  "signalVendors/sentry": typeof signalVendors_sentry;
  "signalVendors/shared": typeof signalVendors_shared;
  "signalVendors/types": typeof signalVendors_types;
  "signalVendors/vercel": typeof signalVendors_vercel;
  "signalVendors/vercelSetup": typeof signalVendors_vercelSetup;
  "signalVendors/webhook": typeof signalVendors_webhook;
  signals: typeof signals;
  teamAccess: typeof teamAccess;
  teamActivity: typeof teamActivity;
  teamCleanup: typeof teamCleanup;
  teamModel: typeof teamModel;
  teamSeed: typeof teamSeed;
  teamWorkload: typeof teamWorkload;
  threadAccess: typeof threadAccess;
  threadAssign: typeof threadAssign;
  threadAttention: typeof threadAttention;
  threadBoard: typeof threadBoard;
  threadCi: typeof threadCi;
  threadCiPoll: typeof threadCiPoll;
  threadCleanup: typeof threadCleanup;
  threadCore: typeof threadCore;
  threadDispatch: typeof threadDispatch;
  threadLinkParse: typeof threadLinkParse;
  threadModel: typeof threadModel;
  threadOps: typeof threadOps;
  threadPermissions: typeof threadPermissions;
  threadPlanning: typeof threadPlanning;
  threadPresence: typeof threadPresence;
  threadRoleOverrides: typeof threadRoleOverrides;
  threadRuns: typeof threadRuns;
  threadSchedule: typeof threadSchedule;
  threadSearch: typeof threadSearch;
  threadStall: typeof threadStall;
  threadSummaries: typeof threadSummaries;
  threadTodoModel: typeof threadTodoModel;
  threadTodos: typeof threadTodos;
  threads: typeof threads;
  untrusted: typeof untrusted;
  workerMcp: typeof workerMcp;
  workerReportModel: typeof workerReportModel;
  workerReports: typeof workerReports;
  workspaces: typeof workspaces;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("../betterAuth/_generated/component.js").ComponentApi<"betterAuth">;
  resend: import("@convex-dev/resend/_generated/component.js").ComponentApi<"resend">;
  migrations: import("@convex-dev/migrations/_generated/component.js").ComponentApi<"migrations">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  agent: import("@convex-dev/agent/_generated/component.js").ComponentApi<"agent">;
};
