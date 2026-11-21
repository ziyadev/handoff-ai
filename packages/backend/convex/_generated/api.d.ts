/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agentRoles from "../agentRoles.js";
import type * as auth from "../auth.js";
import type * as avatars from "../avatars.js";
import type * as crons from "../crons.js";
import type * as email from "../email.js";
import type * as github from "../github.js";
import type * as githubApp from "../githubApp.js";
import type * as githubCleanup from "../githubCleanup.js";
import type * as githubModel from "../githubModel.js";
import type * as harnessCallback from "../harnessCallback.js";
import type * as harnessCleanup from "../harnessCleanup.js";
import type * as harnessProtocol from "../harnessProtocol.js";
import type * as harnessWorker from "../harnessWorker.js";
import type * as harnesses from "../harnesses.js";
import type * as http from "../http.js";
import type * as integrationCleanup from "../integrationCleanup.js";
import type * as integrationCrypto from "../integrationCrypto.js";
import type * as integrationOAuth from "../integrationOAuth.js";
import type * as integrationProviders from "../integrationProviders.js";
import type * as integrationTokens from "../integrationTokens.js";
import type * as integrationTools from "../integrationTools.js";
import type * as integrations from "../integrations.js";
import type * as migrations from "../migrations.js";
import type * as orchestrators from "../orchestrators.js";
import type * as permissions from "../permissions.js";
import type * as preferenceFields from "../preferenceFields.js";
import type * as preferences from "../preferences.js";
import type * as profile from "../profile.js";
import type * as ratelimits from "../ratelimits.js";
import type * as repoPrep from "../repoPrep.js";
import type * as repoPrepProtocol from "../repoPrepProtocol.js";
import type * as repositories from "../repositories.js";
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
import type * as teamCleanup from "../teamCleanup.js";
import type * as teamModel from "../teamModel.js";
import type * as teamSeed from "../teamSeed.js";
import type * as threads from "../threads.js";
import type * as workspaces from "../workspaces.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agentRoles: typeof agentRoles;
  auth: typeof auth;
  avatars: typeof avatars;
  crons: typeof crons;
  email: typeof email;
  github: typeof github;
  githubApp: typeof githubApp;
  githubCleanup: typeof githubCleanup;
  githubModel: typeof githubModel;
  harnessCallback: typeof harnessCallback;
  harnessCleanup: typeof harnessCleanup;
  harnessProtocol: typeof harnessProtocol;
  harnessWorker: typeof harnessWorker;
  harnesses: typeof harnesses;
  http: typeof http;
  integrationCleanup: typeof integrationCleanup;
  integrationCrypto: typeof integrationCrypto;
  integrationOAuth: typeof integrationOAuth;
  integrationProviders: typeof integrationProviders;
  integrationTokens: typeof integrationTokens;
  integrationTools: typeof integrationTools;
  integrations: typeof integrations;
  migrations: typeof migrations;
  orchestrators: typeof orchestrators;
  permissions: typeof permissions;
  preferenceFields: typeof preferenceFields;
  preferences: typeof preferences;
  profile: typeof profile;
  ratelimits: typeof ratelimits;
  repoPrep: typeof repoPrep;
  repoPrepProtocol: typeof repoPrepProtocol;
  repositories: typeof repositories;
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
  teamCleanup: typeof teamCleanup;
  teamModel: typeof teamModel;
  teamSeed: typeof teamSeed;
  threads: typeof threads;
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
};
