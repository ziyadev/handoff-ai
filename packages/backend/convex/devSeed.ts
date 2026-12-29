import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { env, internalMutation, internalQuery } from "./_generated/server";
import { clearAgentLive, writeAgentDraft, writeAgentLive } from "./agentLive";
import { longReply, seededActivity } from "./longThreadSeed";
import { createOrchestrator } from "./orchestrators";
import { activeOrchestrators } from "./teamModel";
import {
  findAgent,
  insertActivity,
  pickRepository,
  requireLead,
  threadAgents,
  workspaceMembers,
  workspaceRepositories,
} from "./threadCore";
import type { ThreadPriority } from "./threadModel";
import { storedPriority } from "./threadModel";
import { createManualThread } from "./threads";

// Local-only demo data: backlog threads grounded in the demo repo
// (ziyadev/feedbackr: Nx monorepo, NestJS + GraphQL + Prisma API in apps/api,
// Next.js dashboard in apps/web), created through the same path as the
// composer's "Add to backlog" (createManualThread with status `backlog`), so
// nobody is woken and nothing is spent. Idempotent: titles that already
// exist in the workspace are skipped. Refuses to run unless CONVEX_SITE_URL
// is a loopback URL.
//
//   bunx convex run devSeed:rewriteLegacyDemo '{"organizationId":"…"}'
//   bunx convex run devSeed:demoRepository '{"organizationId":"…","userId":"…","fullName":"octocat/Hello-World"}'
//   bunx convex run devSeed:demoBacklog '{"organizationId":"…","userId":"…"}'
//
// For the chat's perf runs (apps/web/scripts/perf-chat.ts): a thread with
// `items` timeline entries, scripted live rows, and one pending approval.
//   bunx convex run devSeed:longThread '{"organizationId":"…","userId":"…","items":500}'

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const EXISTING_SCAN_LIMIT = 2000;

const assertLocal = () => {
  const host = new URL(env.CONVEX_SITE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      "devSeed only runs on a local deployment (CONVEX_SITE_URL on localhost)."
    );
  }
};

/** Which specialist the thread suits (documentation only: backlog starts with the lead). */
type DemoArea = "fix" | "hygiene" | "qa" | "release" | "security";

interface DemoThread {
  area: DemoArea;
  brief: string;
  priority: ThreadPriority;
  title: string;
}

const DEMO_THREADS: readonly DemoThread[] = [
  {
    area: "security",
    priority: "urgent",
    title: "Password reset accepts expired and already-used tokens",
    brief:
      "AuthService.handlechangePassword resolves the user with TokenService.getIdentifierByToken, which ignores `expires`, doesn't distinguish reset tokens from magic-login tokens, and never deletes the token. So an expired or already-used reset link (or a login link) can still change a password. Validate type and expiry before changing the password, delete the token after use, and add specs for the expired, reused and wrong-type cases.",
  },
  {
    area: "fix",
    priority: "urgent",
    title: "getFeedbacks crashes when orderBy or pagination is omitted",
    brief:
      "Both args are nullable in FeedbackResolver, but FeedbackService.handleGetAllFeedbacks destructures `{ take, cursor }` from pagination and reads `orderBy.key`, so a call without them throws a TypeError. The dashboard's FeedbackTable calls the query with no variables, so /dashboard/feedback is broken today. Default to createdAt desc and take 10, cap take at 100, and cover both defaults in feedback.service.spec.ts.",
  },
  {
    area: "security",
    priority: "high",
    title: "Rate-limit the public createFeedback mutation",
    brief:
      "PublicFeedbackResolver.createFeedback is intentionally unauthenticated, but nothing limits how often it can be called, so one client can flood a workspace with feedback. @nestjs/throttler is already a dependency of apps/api but isn't wired up. Register ThrottlerModule with a GraphQL-aware guard, limit createFeedback per IP (e.g. 10/minute), and add a test that the 11th request is rejected.",
  },
  {
    area: "qa",
    priority: "medium",
    title: "Add unit tests for workspace invitations",
    brief:
      "WorkspaceService.handleSendWorkspaceInvitation has no tests. Add workspace.service.spec.ts covering: workspace not found, email already a member, email already invited, and the success path (invitation created with a 15-day expiry and sendWorkspaceInvitationEmail called once). Mock the repositories and EmailService like feedback.service.spec.ts does.",
  },
  {
    area: "release",
    priority: "medium",
    title: "Start a CHANGELOG and version the apps for v0.1.0",
    brief:
      "There's no CHANGELOG and every package.json is still 0.0.0 / 0.0.1. Add a CHANGELOG.md in Keep a Changelog format with a v0.1.0 entry built from merged PRs #19 to #31 (createFeedback, auth hardening, R2 credentials fix, Google and Twitter OAuth), grouped into Added / Fixed / Security, with each line linking its PR. Bump the root, api and web versions to 0.1.0 and document the release steps in the README.",
  },
  {
    area: "fix",
    priority: "high",
    title: "Users without a workspace are redirected to a 404",
    brief:
      "apps/web/src/middlewares/withWorkspace.ts redirects signed-in users with no workspace to /onboarding, but app/onboarding has no page.tsx (only workspace, company, team and finish). They land on a 404 instead of the onboarding flow. Redirect to /onboarding/workspace (or add an index page that redirects there) and add a middleware test for it.",
  },
  {
    area: "security",
    priority: "high",
    title: "Stop leaking registered emails from sendResetPasswordLink",
    brief:
      'AuthService.handleSendResetPasswordLink returns an EMAIL_NOT_FOUND error (setEmailNotFoundError) for unknown addresses, so anyone can check which emails have an account. Always return `success: true` whether or not the user exists, keep the existing per-email attempt limit, and only send the email when the user exists. Update the copy in send-reset-password-form.tsx to "If an account exists, we\'ve sent a link", and add a spec.',
  },
  {
    area: "hygiene",
    priority: "medium",
    title: "Replace the Nx boilerplate README with real setup docs",
    brief:
      "README.md is still the generated Nx welcome text. Document what Feedbacker is, the prerequisites (Bun, Postgres, Redis, devbox), how to run the api and web apps, run Prisma migrations and seeds, and run tests. Add apps/api/.env.example listing every variable from src/common/config/env.ts plus SESSION_SECRET, PUBLIC_BASE_FRONTEND_URL and the R2 keys, with placeholder values only.",
  },
  {
    area: "fix",
    priority: "high",
    title: "createWorkspace returns an empty error list when the slug is taken",
    brief:
      "In WorkspaceService.handleCreateWorkspace, the slug-taken branch returns `errors.build()` without ever calling `setSlugAlreadyTaken()`, so the onboarding form gets a failed result with no error to show. Call the builder method so the result carries SLUG_ALREADY_TAKEN, show it under the slug field in create-workspace-form.tsx, and add a spec for the duplicate-slug case.",
  },
  {
    area: "fix",
    priority: "high",
    title: "Invitation duplicate check ignores the workspace",
    brief:
      "handleSendWorkspaceInvitation looks for a pending, unexpired invitation by email only, without filtering by workspaceId. So anyone with a pending invite to workspace A can't be invited to workspace B (EMAIL_ALREADY_INVITED). Add `workspaceId` to the findFirst filter and add a test with two workspaces inviting the same email.",
  },
  {
    area: "security",
    priority: "high",
    title: "Reject feedback for workspaces that don't exist",
    brief:
      'The Prisma datasource uses relationMode = "prisma", so there\'s no foreign key and handleCreateFeedback will insert feedback for any workspaceId string. That allows orphan rows and makes spam trivial. Look up the workspace before creating the feedback and return a clean BadRequest for unknown ids, with a case in public-feedback.resolver.spec.ts.',
  },
  {
    area: "qa",
    priority: "medium",
    title: "Add tests for CursorService pagination",
    brief:
      "CursorService (src/common/modules/cursor) drives every paginated query but has no tests. Cover createCursorObject with and without a cursor, and createPaginationResponse for: empty list, exactly `take` items, `take + 1` items (hasNextPage true, extra item dropped), and `take` undefined (currently hasNextPage is always false). Fix the undefined-take case if the test shows it's wrong.",
  },
  {
    area: "release",
    priority: "medium",
    title: "Validate the Prisma schema and migrations in CI",
    brief:
      ".github/workflows/ci.yml only runs `nx affected -t lint test build`, so a schema change without a migration can merge unnoticed. Add steps that run `prisma validate` and `prisma migrate diff --from-migrations --to-schema-datamodel --exit-code` against a Postgres service container, using apps/api/prisma/schema. CI should fail when the schema and migrations disagree.",
  },
  {
    area: "security",
    priority: "high",
    title: "Store normalized emails on credentials sign-up",
    brief:
      'handleCredentialsSignUp checks for an existing user with normalizeString(dto.email) but saves the raw dto.email through UserBuilder.setEmail. Because User.email has no unique constraint, "Bob@x.com" and "bob@x.com" can become two accounts. Save the normalized email, add a migration with a unique index on User.email (fail loudly if duplicates exist), and add a spec for mixed-case sign-up.',
  },
  {
    area: "fix",
    priority: "medium",
    title: "FeedbackMapper crashes on null or object metadata",
    brief:
      'FeedbackMapper.toModel does `JSON.parse(entity.metadata.toString())`, which throws when the nullable Json column is null and when it holds an object rather than a string ("[object Object]"). handleCreateFeedback also stores `JSON.stringify({})` strings inside a Json column. Store plain objects, make the mapper accept null, string or object, and add mapper tests for all three.',
  },
  {
    area: "security",
    priority: "medium",
    title: "Disable GraphQL playground and debug mode in production",
    brief:
      "GraphQLModule.forRoot in app.module.ts sets `debug: true` and `playground: true` unconditionally, so production exposes the playground and full error stack traces. Enable both only when NODE_ENV isn't production, and turn off introspection in production as well. Add a short test or config assertion for the production settings.",
  },
  {
    area: "fix",
    priority: "medium",
    title: "Add loading, empty and error states to the feedback table",
    brief:
      "FeedbackTable (apps/web/src/features/feedback/table/feedback-table/table.tsx) renders the bare string 'loading...' and ignores query errors. Show Skeleton rows while loading, a Callout with a Retry button on error, and an empty state (\"No feedback yet\" plus a link to the install docs) when there are no nodes. Use the existing ui/Skeleton and ui/Callout components.",
  },
  {
    area: "qa",
    priority: "medium",
    title: "Add unit tests for TokenService",
    brief:
      "TokenService (src/modules/token) issues magic-login and reset-password tokens but has no spec. Cover generate (token stored with the right identifier and a 10 or 5 minute expiry), validate (unknown, expired and valid tokens) and getIdentifierByToken. Mock TokenRepository and use jest fake timers for expiry.",
  },
  {
    area: "security",
    priority: "medium",
    title: "Re-check workspace membership instead of trusting the session role",
    brief:
      "WorkspaceStrategy authorizes from `req.session.workspace.role`, which is written once at sign-in or workspace creation and lives for the 90-day session. A removed or demoted member keeps their old access until the session expires. Look up the WorkspaceMember on each request (with a short cache-manager cache), reject non-members, and extend auth.security.spec.ts for the removed and demoted cases.",
  },
  {
    area: "fix",
    priority: "medium",
    title: "Add an updateFeedback mutation for status, priority and assignee",
    brief:
      "The API can list and create feedback but not change it, so the Edit row action in DataTableRowActions.tsx has nothing to call. Add an `updateFeedback(id, input)` mutation on FeedbackResolver, restricted to ADMIN and EDITOR via @WorkspaceAuth, that updates status, priority and assignedToId for feedback in the caller's workspace only. Add service tests, including the other-workspace case.",
  },
  {
    area: "hygiene",
    priority: "medium",
    title: "Validate every required env var at API boot",
    brief:
      "src/common/config/env.ts validates JWT, OAuth and Resend keys but not SESSION_SECRET, PUBLIC_BASE_FRONTEND_URL (used by cors.config.ts), the R2 keys, or the Redis connection settings. A missing value only surfaces later at runtime. Add them to the zod schema (R2 endpoint and bucket included, so R2Strategy stops hardcoding them) and update seed-env.spec.ts if it's affected.",
  },
  {
    area: "release",
    priority: "low",
    title: "Upgrade Nx from 20.3 to 22",
    brief:
      "Dependabot PR #22 only bumps the `nx` package, which would leave the @nx/* plugins on 20.3.1. Run `nx migrate latest`, apply the generated migrations, and keep every @nx/* package on the same version. Lint, test and build must pass in CI; close #22 once this lands.",
  },
  {
    area: "security",
    priority: "medium",
    title: "Scope upload keys to the workspace and stop public-read uploads",
    brief:
      "StorageResolver.getUploadPresignedUrl only requires @Auth, signs keys like `temp/<uuid>-<timestamp>` with `ACL: 'public-read'`, and the URL is valid for an hour. Require @WorkspaceAuth (admin or editor), prefix keys with `workspaces/<workspaceId>/`, drop the public-read ACL, cut the expiry to 5 minutes, and return the key alongside the URL. Update r2.strategy.spec.ts.",
  },
  {
    area: "fix",
    priority: "low",
    title: "Validate workspace slug format",
    brief:
      'CreateWorkspaceDto and IsWorkspaceSlugValidDto only check the slug\'s length, so values like "My Team!" are accepted and break URLs. Add `@Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)` to both DTOs, lowercase the input, and apply the same rule in the zod schema in create-workspace-form.tsx so users see the error inline.',
  },
  {
    area: "fix",
    priority: "medium",
    title: "Implement accepting a workspace invitation",
    brief:
      "Invitations are created, but the invitation email is sent with `url: ''` (a TODO in workspace.service.ts) and there's no way to accept one. Add an acceptWorkspaceInvitation mutation that checks the invitation is pending, unexpired and addressed to the signed-in user's email, creates the WorkspaceMember with the invited role, and marks it accepted. Then send a link to /invite/<id> on PUBLIC_BASE_APP_ORIGIN in the email.",
  },
  {
    area: "qa",
    priority: "low",
    title: "Add specs for untested packages/utils helpers",
    brief:
      "Only chunk and truncate have specs in packages/utils. Add jest specs for time-ago, pluralize, smart-truncate, normalize-string and urls, covering edge cases (empty strings, zero and one for pluralize, future dates for time-ago). Fix any bug the tests uncover in the same PR.",
  },
  {
    area: "security",
    priority: "low",
    title: "Apply helmet security headers in the API",
    brief:
      "helmet is listed in apps/api/package.json but never used, so the API sends no security headers. Apply it in appConfig (src/common/config/app.config.ts) with a CSP that still lets the GraphQL playground load in development. Add a supertest check that responses include X-Content-Type-Options and Strict-Transport-Security.",
  },
  {
    area: "hygiene",
    priority: "low",
    title: "Accessibility pass on the auth and onboarding forms",
    brief:
      "Go through sign-in-form, sign-up-form, send-reset-password-form and the onboarding team-form. Every input needs a programmatic label, InputMessage errors need to be tied to their fields with aria-describedby and aria-invalid, and focus should move to the first invalid field on submit. The provider buttons need accessible names, since their icons are aria-hidden.",
  },
  {
    area: "qa",
    priority: "low",
    title: "Test the web middleware redirects",
    brief:
      "apps/web/src/middlewares (withUser, withWorkspace, stackHandler) decide who reaches /dashboard and /onboarding, but only request-session has a spec. Add tests that mock getRequestSession and assert redirects for: signed out on /dashboard, signed in without a workspace, and signed in with a workspace (passes through).",
  },
  {
    area: "release",
    priority: "low",
    title: "Pin Bun and cache dependencies in CI",
    brief:
      "ci.yml installs `bun-version: latest` and runs `bun install --no-cache`, so builds aren't reproducible and every run reinstalls from scratch. Pin Bun to the version the repo uses (add a .bun-version or packageManager field), cache ~/.bun/install/cache keyed on bun.lockb, and use `bun install --frozen-lockfile`.",
  },
  {
    area: "hygiene",
    priority: "low",
    title: "Remove unused dependencies from apps/api",
    brief:
      "apps/api/package.json lists several overlapping or unused packages: moment and luxon, redis and ioredis, csrf-csrf and ncsrf, amqplib, lucide-react, and the root's typeorm and @nestjs/typeorm (the API uses Prisma). Remove the ones with no imports, keep one of each pair, and confirm lint, test and build still pass.",
  },
];

/** The first, repo-agnostic demo set; rewritten in place by rewriteLegacyDemo. */
const LEGACY_TITLES = new Set([
  "Rotate leaked Stripe key found in commit history and add secret scanning",
  "Audit API routes for missing auth checks",
  "Upgrade dependencies with critical CVEs (npm audit)",
  "Fix: dashboard crashes when a workspace has no repos",
  "Flaky test: checkout total sometimes off by one cent",
  "Add end-to-end tests for the sign-up and invite flow",
  "Speed up the threads list query (slow over 500 threads)",
  "Prepare v2.4 release notes and changelog from merged PRs",
]);

const workspaceThreads = async (ctx: MutationCtx, organizationId: string) =>
  await ctx.db
    .query("threads")
    .withIndex("by_organizationId_and_updatedAt", (q) =>
      q.eq("organizationId", organizationId)
    )
    .take(EXISTING_SCAN_LIMIT);

/**
 * Gives a legacy demo thread a new demo's title, priority and brief, the
 * way createManualThread would have written them: the brief message's body,
 * and `lastUpdate` mirroring it.
 */
const rewriteThread = async (
  ctx: MutationCtx,
  thread: Doc<"threads">,
  demo: DemoThread
) => {
  const brief = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", thread._id).eq("type", "message")
    )
    .first();
  if (brief?.type !== "message") {
    throw new Error(`Thread ${thread.number} has no brief message.`);
  }
  await ctx.db.patch("threadActivities", brief._id, { body: demo.brief });
  await ctx.db.patch("threads", thread._id, {
    title: demo.title,
    priority: storedPriority(demo.priority),
    lastUpdate: { authorKey: brief.authorId, text: demo.brief, at: brief.at },
    updatedAt: Date.now(),
  });
};

export const rewriteLegacyDemo = internalMutation({
  args: { organizationId: v.string() },
  returns: v.array(v.object({ number: v.number(), title: v.string() })),
  handler: async (ctx, args) => {
    assertLocal();
    const threads = await workspaceThreads(ctx, args.organizationId);
    const titles = new Set(threads.map((thread) => thread.title));
    const pending = DEMO_THREADS.filter((demo) => !titles.has(demo.title));
    const legacy = threads
      .filter(
        (thread) =>
          thread.status === "backlog" && LEGACY_TITLES.has(thread.title)
      )
      .sort((a, b) => a.number - b.number);
    const rewritten: { number: number; title: string }[] = [];
    for (const [index, thread] of legacy.entries()) {
      const demo = pending[index];
      if (!demo) {
        break;
      }
      // biome-ignore lint/performance/noAwaitInLoops: a handful of rows, in key order.
      await rewriteThread(ctx, thread, demo);
      rewritten.push({ number: thread.number, title: demo.title });
    }
    return rewritten;
  },
});

export const demoBacklog = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    repoFullName: v.optional(v.string()),
  },
  returns: v.object({
    created: v.array(v.object({ key: v.string(), title: v.string() })),
    skipped: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    assertLocal();
    const members = await workspaceMembers(ctx, args.organizationId);
    if (!members.some((member) => member.userId === args.userId)) {
      throw new Error("That user isn't a member of that workspace.");
    }
    const repositories = await workspaceRepositories(ctx, args.organizationId);
    const repository = pickRepository(repositories, args.repoFullName);
    const existing = await workspaceThreads(ctx, args.organizationId);
    const titles = new Set(existing.map((thread) => thread.title));
    const actor = { organizationId: args.organizationId, userId: args.userId };
    const created: { key: string; title: string }[] = [];
    const skipped: string[] = [];
    for (const demo of DEMO_THREADS) {
      if (titles.has(demo.title)) {
        skipped.push(demo.title);
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: sequential so keys follow the list order.
      const { key } = await createManualThread(ctx, actor, {
        title: demo.title,
        brief: demo.brief,
        priority: demo.priority,
        repositoryId: repository?._id,
        status: "backlog",
      });
      created.push({ key, title: demo.title });
    }
    return { created, skipped };
  },
});

const DEMO_INSTALLATION_ID = 1;
const DEMO_REPO_ID_BASE = 1_000_000;

/**
 * A connected public repository without a GitHub App, so hand-offs can be
 * tried locally. Clones are public and read-only; PRs need the real App.
 */
export const demoRepository = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    fullName: v.string(),
    defaultBranch: v.optional(v.string()),
  },
  returns: v.id("repositories"),
  handler: async (ctx, args) => {
    assertLocal();
    const [owner, name] = args.fullName.split("/");
    if (!(owner && name)) {
      throw new Error("fullName must be owner/name.");
    }
    const existing = await workspaceRepositories(ctx, args.organizationId);
    const known = existing.find((repo) => repo.fullName === args.fullName);
    if (known) {
      return known._id;
    }
    const now = Date.now();
    const base = { organizationId: args.organizationId, updatedAt: now };
    const installation = await ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("installationId", DEMO_INSTALLATION_ID)
      )
      .first();
    const installationId =
      installation?._id ??
      (await ctx.db.insert("githubInstallations", {
        ...base,
        installationId: DEMO_INSTALLATION_ID,
        accountLogin: owner,
        accountType: "User",
        repositorySelection: "selected",
        connectedBy: args.userId,
        connectedAt: now,
      }));
    return await ctx.db.insert("repositories", {
      ...base,
      installationId,
      githubRepoId: DEMO_REPO_ID_BASE + existing.length,
      owner,
      name,
      fullName: args.fullName,
      defaultBranch: args.defaultBranch ?? "main",
      private: false,
      htmlUrl: `https://github.com/${args.fullName}`,
      cloneUrl: `https://github.com/${args.fullName}.git`,
      addedBy: args.userId,
      addedAt: now,
      sandboxSize: "small",
    });
  },
});

const MAX_SEED_ITEMS = 2000;
const SEED_ITEM_GAP_MS = 60_000;
const SEED_WORKER = "fixer";

/** A thread in progress with `items` varied entries; nobody is woken. */
export const longThread = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    items: v.number(),
  },
  returns: v.object({
    key: v.string(),
    leadKey: v.string(),
    threadId: v.id("threads"),
  }),
  handler: async (ctx, args) => {
    assertLocal();
    const items = Math.min(args.items, MAX_SEED_ITEMS);
    const { key, threadId } = await createManualThread(
      ctx,
      { organizationId: args.organizationId, userId: args.userId },
      {
        title: `Checkout ignores valid discount codes (${items} entries)`,
        brief: "Checkout does nothing when a discount code is applied.",
        status: "backlog",
      }
    );
    const thread = await ctx.db.get("threads", threadId);
    if (!thread) {
      throw new Error("The thread was not created.");
    }
    await ctx.db.patch("threads", threadId, { status: "progress" });
    const lead = await ctx.db
      .query("threadAgents")
      .withIndex("by_threadId_and_key", (q) => q.eq("threadId", threadId))
      .first();
    if (!lead) {
      throw new Error("The thread has no lead.");
    }
    await ctx.db.insert("threadAgents", {
      threadId,
      organizationId: args.organizationId,
      key: SEED_WORKER,
      kind: "worker",
      orchestratorId: lead.orchestratorId,
      harnessId: "claude-code",
      modelId: "claude-sonnet-5-5",
      name: "Fixer",
      roleLabel: "Fixer",
      status: "done",
      costUsd: 0,
      delegatedByKey: lead.key,
    });
    const keys = {
      human: `user:${args.userId}`,
      lead: lead.key,
      worker: SEED_WORKER,
    };
    const start = Date.now() - items * SEED_ITEM_GAP_MS;
    for (let index = 0; index < items; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: inserted in timeline order
      await ctx.db.insert("threadActivities", {
        ...seededActivity(index, keys),
        threadId,
        organizationId: args.organizationId,
        at: start + index * SEED_ITEM_GAP_MS,
      } as Doc<"threadActivities">);
    }
    return { key, leadKey: lead.key, threadId };
  },
});

/** The markdown the perf runs stream (about `words` words). */
export const replyText = internalQuery({
  args: { words: v.number() },
  returns: v.string(),
  handler: (_ctx, { words }) => longReply(words),
});

/**
 * What a turn writes while it runs, without a model: `agents` orchestrators
 * at a step, a reply so far (`draft`), and with `post` the finished message.
 * No text and no step ends every turn.
 */
export const live = internalMutation({
  args: {
    threadId: v.id("threads"),
    agents: v.optional(v.number()),
    draft: v.optional(v.string()),
    label: v.optional(v.string()),
    phase: v.optional(
      v.union(v.literal("thinking"), v.literal("tool"), v.literal("writing"))
    ),
    post: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    assertLocal();
    const thread = await ctx.db.get("threads", args.threadId);
    const lead = thread
      ? (await threadAgents(ctx, thread._id)).find(
          (agent) => agent.kind === "orchestrator"
        )
      : undefined;
    if (!(thread && lead)) {
      throw new Error("No such thread.");
    }
    const now = Date.now();
    const step = {
      at: now,
      label: args.label ?? "Thinking",
      phase: args.phase ?? "thinking",
      step: 0,
    } as const;
    const { _creationTime: _time, _id: _leadId, ...fields } = lead;
    const busy = args.post === undefined && Boolean(args.draft ?? args.label);
    const status = busy ? ("working" as const) : ("done" as const);
    const writeRow = async (key: string) => {
      if (!busy) {
        await clearAgentLive(ctx, thread._id, key);
      } else if (args.draft === undefined) {
        await writeAgentLive(ctx, thread, key, step);
      } else {
        await writeAgentDraft(ctx, thread, key, args.draft, step);
      }
    };
    for (let index = 0; index < (args.agents ?? 1); index += 1) {
      const key = index === 0 ? lead.key : `helper-${index}`;
      // biome-ignore lint/performance/noAwaitInLoops: a handful of agents
      const known = await findAgent(ctx, thread._id, key);
      const id =
        known?._id ??
        (await ctx.db.insert("threadAgents", {
          ...fields,
          key,
          name: `Helper ${index}`,
        }));
      if (known?.status !== status) {
        await ctx.db.patch("threadAgents", id, {
          status,
          activity: busy ? "Thinking" : undefined,
        });
      }
      await writeRow(key);
    }
    if (args.post !== undefined) {
      await insertActivity(ctx, thread, {
        type: "message",
        authorKey: lead.key,
        authorId: lead.key,
        body: args.post,
      });
    }
    return null;
  },
});

/** One pending approval from the lead. */
export const ask = internalMutation({
  args: { threadId: v.id("threads"), question: v.string() },
  returns: v.id("threadActivities"),
  handler: async (ctx, { threadId, question }) => {
    assertLocal();
    const thread = await ctx.db.get("threads", threadId);
    const lead = thread
      ? (await threadAgents(ctx, thread._id)).find(
          (agent) => agent.kind === "orchestrator"
        )
      : undefined;
    if (!(thread && lead)) {
      throw new Error("No such thread.");
    }
    return await insertActivity(ctx, thread, {
      type: "approval",
      authorKey: lead.key,
      authorId: lead.key,
      question,
      detail: "Two files changed, tests pass on the branch.",
      state: "pending",
    });
  },
});

// Agents handing work to each other (agentHandoffs.ts), for the desktop e2e:
// teams that take hand-offs, and a task one of them starts with.
//   bunx convex run devSeed:handoffTeams '{"organizationId":"…","userId":"…","teams":[{"name":"Sales","charter":"…"}]}'
//   bunx convex run devSeed:teamTask '{"organizationId":"…","userId":"…","team":"sales","title":"…","brief":"…"}'

/** Teams that take hand-offs (an existing name is kept). */
export const handoffTeams = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    teams: v.array(v.object({ name: v.string(), charter: v.string() })),
  },
  returns: v.array(v.object({ name: v.string(), slug: v.string() })),
  handler: async (ctx, { organizationId, userId, teams }) => {
    assertLocal();
    await requireLead(ctx, organizationId, userId);
    const made: { name: string; slug: string }[] = [];
    for (const team of teams) {
      // biome-ignore lint/performance/noAwaitInLoops: in order (slugs and positions).
      const existing = (await activeOrchestrators(ctx, organizationId)).find(
        (row) => row.name === team.name
      );
      if (existing) {
        made.push({ name: existing.name, slug: existing.slug });
        continue;
      }
      const created = await createOrchestrator(
        ctx,
        { organizationId, userId },
        {
          name: team.name,
          charter: team.charter,
          icon: "rocket",
          scope: [],
          copyRoleIds: [],
        }
      );
      made.push({ name: team.name, slug: created.slug });
    }
    return made;
  },
});

/** A task picked up by `team` (a specialist that takes hand-offs). */
export const teamTask = internalMutation({
  args: {
    organizationId: v.string(),
    userId: v.string(),
    team: v.string(),
    title: v.string(),
    brief: v.string(),
  },
  returns: v.object({ threadId: v.id("threads"), key: v.string() }),
  handler: async (ctx, args) => {
    assertLocal();
    const team = (await activeOrchestrators(ctx, args.organizationId)).find(
      (row) => row.slug === args.team
    );
    if (!team) {
      throw new Error(`No team ${args.team}.`);
    }
    return await createManualThread(
      ctx,
      { organizationId: args.organizationId, userId: args.userId },
      {
        title: args.title,
        brief: args.brief,
        repositoryId: null,
        orchestratorId: team._id,
      }
    );
  },
});
