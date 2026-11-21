import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
} from "../_generated/server";
import {
  encryptSecret,
  INTEGRATION_KEY_VERSION,
  randomToken,
} from "../integrationCrypto";
import { ingestUrl } from "../signalIngest";
import type { SignalSourceKind } from "../signalModel";
import { signalSourceKindValidator } from "../signalModel";
import { findLead } from "../teamModel";
import { ensureTeam } from "../teamSeed";

// Local-only fixtures for `scripts/signals-e2e.ts`: a throwaway workspace
// (`E2E_ORG`) with one source per kind (plus a `burst` webhook source for the
// rate limit check), a fake GitHub App installation linked to it, the default
// team and one extra rule the e2e asserts on. Every function refuses to run
// unless CONVEX_SITE_URL is a loopback URL (the local `convex dev` backend).
//
//   bunx convex run signalVendors/devSeed:seed
//   bunx convex run signalVendors/devSeed:summary

export const E2E_ORG = "e2e-signals";
const E2E_USER = "e2e";
/** `installation.id` in tests/fixtures/signals/github-*.json. */
export const E2E_GITHUB_INSTALLATION_ID = 55_501_234;
export const E2E_RULE_CONDITION = "e2e: critical Grafana alerts";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const PER_SOURCE_SECRETS: SignalSourceKind[] = [
  "webhook",
  "posthog",
  "sentry",
  "vercel",
  "linear",
  "grafana",
];
const CLEANUP_BATCH = 1000;
const SUMMARY_LIMIT = 100;

const assertLocal = () => {
  const host = new URL(env.CONVEX_SITE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      "signalVendors/devSeed only runs on a local deployment (CONVEX_SITE_URL on localhost)."
    );
  }
};

const seededSource = v.object({
  name: v.string(),
  kind: signalSourceKindValidator,
  publicId: v.string(),
  signingSecretEnc: v.optional(v.string()),
  secretHint: v.optional(v.string()),
});

const deleteWorkspaceData = async (ctx: MutationCtx) => {
  const sources = await ctx.db
    .query("signalSources")
    .withIndex("by_organizationId_and_kind", (q) =>
      q.eq("organizationId", E2E_ORG)
    )
    .take(CLEANUP_BATCH);
  await Promise.all(
    sources.map(async (source) => {
      const [events, secrets] = await Promise.all([
        ctx.db
          .query("signalEvents")
          .withIndex("by_sourceId_and_deliveryId", (q) =>
            q.eq("sourceId", source._id)
          )
          .take(CLEANUP_BATCH),
        ctx.db
          .query("signalSourceSecrets")
          .withIndex("by_sourceId", (q) => q.eq("sourceId", source._id))
          .take(CLEANUP_BATCH),
      ]);
      await Promise.all([
        ...events.map((row) => ctx.db.delete("signalEvents", row._id)),
        ...secrets.map((row) => ctx.db.delete("signalSourceSecrets", row._id)),
        ctx.db.delete("signalSources", source._id),
      ]);
    })
  );
  const [signals, installations] = await Promise.all([
    ctx.db
      .query("signals")
      .withIndex("by_organizationId_and_lastSeenAt", (q) =>
        q.eq("organizationId", E2E_ORG)
      )
      .take(CLEANUP_BATCH),
    ctx.db
      .query("githubInstallations")
      .withIndex("by_organizationId_and_installationId", (q) =>
        q.eq("organizationId", E2E_ORG)
      )
      .take(CLEANUP_BATCH),
  ]);
  await Promise.all([
    ...signals.map((row) => ctx.db.delete("signals", row._id)),
    ...installations.map((row) =>
      ctx.db.delete("githubInstallations", row._id)
    ),
  ]);
};

/** Default team plus a first-position rule the e2e expects to match. */
const ensureRules = async (ctx: MutationCtx) => {
  await ensureTeam(ctx, E2E_ORG, E2E_USER);
  const lead = await findLead(ctx, E2E_ORG);
  if (!lead) {
    throw new Error("The e2e workspace has no lead orchestrator.");
  }
  const existing = await ctx.db
    .query("orchestratorRules")
    .withIndex("by_orchestratorId_and_position", (q) =>
      q.eq("orchestratorId", lead._id)
    )
    .take(CLEANUP_BATCH);
  if (existing.some((rule) => rule.condition === E2E_RULE_CONDITION)) {
    return;
  }
  const now = Date.now();
  const first = Math.min(0, ...existing.map((rule) => rule.position));
  await ctx.db.insert("orchestratorRules", {
    organizationId: E2E_ORG,
    createdBy: E2E_USER,
    updatedBy: E2E_USER,
    updatedAt: now,
    revision: 1,
    orchestratorId: lead._id,
    position: first - 1,
    source: "grafana",
    condition: E2E_RULE_CONDITION,
    action: "notify",
    enabled: true,
    match: { all: [{ field: "severity", op: "gte", value: "critical" }] },
  });
};

/** Wipes the e2e workspace's signal data and inserts fresh sources. */
export const reset = internalMutation({
  args: { sources: v.array(seededSource) },
  returns: v.array(
    v.object({ id: v.id("signalSources"), publicId: v.string() })
  ),
  handler: async (ctx, { sources }) => {
    assertLocal();
    await deleteWorkspaceData(ctx);
    await ensureRules(ctx);
    const now = Date.now();
    await ctx.db.insert("githubInstallations", {
      organizationId: E2E_ORG,
      installationId: E2E_GITHUB_INSTALLATION_ID,
      accountLogin: "acme",
      accountType: "Organization",
      repositorySelection: "all",
      connectedBy: E2E_USER,
      connectedAt: now,
      updatedAt: now,
    });
    const created: Array<{ id: Id<"signalSources">; publicId: string }> = [];
    for (const source of sources) {
      // biome-ignore lint/performance/noAwaitInLoops: keeps creation order
      const id = await ctx.db.insert("signalSources", {
        organizationId: E2E_ORG,
        kind: source.kind,
        name: source.name,
        publicId: source.publicId,
        status: "active",
        setup: { mode: source.kind === "github" ? "app" : "manual" },
        config: {},
        secretHint: source.secretHint,
        createdBy: E2E_USER,
      });
      if (source.signingSecretEnc) {
        await ctx.db.insert("signalSourceSecrets", {
          organizationId: E2E_ORG,
          sourceId: id,
          signingSecretEnc: source.signingSecretEnc,
          keyVersion: INTEGRATION_KEY_VERSION,
        });
      }
      created.push({ id, publicId: source.publicId });
    }
    return created;
  },
});

const seededView = v.object({
  name: v.string(),
  kind: signalSourceKindValidator,
  url: v.union(v.string(), v.null()),
  secret: v.union(v.string(), v.null()),
});

/**
 * Seeds the e2e workspace and returns each source's ingest URL and plaintext
 * secret (test values, local only).
 */
export const seed = internalAction({
  args: {},
  returns: v.object({
    organizationId: v.string(),
    githubInstallationId: v.number(),
    sources: v.array(seededView),
  }),
  handler: async (ctx) => {
    assertLocal();
    const plans = [
      ...PER_SOURCE_SECRETS.map((kind) => ({ name: `e2e ${kind}`, kind })),
      { name: "e2e burst", kind: "webhook" as const },
      { name: "e2e github", kind: "github" as const },
    ];
    const prepared = await Promise.all(
      plans.map(async (plan) => {
        const secret =
          plan.kind === "github" ? null : `whsec_${randomToken(24)}`;
        return {
          ...plan,
          publicId: randomToken(18),
          secret,
          signingSecretEnc: secret ? await encryptSecret(secret) : undefined,
          secretHint: secret?.slice(-4),
        };
      })
    );
    await ctx.runMutation(internal.signalVendors.devSeed.reset, {
      sources: prepared.map(({ secret: _secret, ...source }) => source),
    });
    return {
      organizationId: E2E_ORG,
      githubInstallationId: E2E_GITHUB_INSTALLATION_ID,
      sources: prepared.map((source) => ({
        name: source.name,
        kind: source.kind,
        url: ingestUrl(source.kind, source.publicId),
        secret: source.secret,
      })),
    };
  },
});

/** The e2e workspace's signals, newest first (what the e2e asserts on). */
export const summary = internalQuery({
  args: {},
  returns: v.array(
    v.object({
      source: signalSourceKindValidator,
      kind: v.string(),
      title: v.string(),
      severity: v.string(),
      fingerprint: v.string(),
      occurrenceCount: v.number(),
      decision: v.string(),
      rule: v.union(v.string(), v.null()),
      dispatch: v.string(),
    })
  ),
  handler: async (ctx) => {
    assertLocal();
    const signals = await ctx.db
      .query("signals")
      .withIndex("by_organizationId_and_lastSeenAt", (q) =>
        q.eq("organizationId", E2E_ORG)
      )
      .order("desc")
      .take(SUMMARY_LIMIT);
    return signals.map((signal) => ({
      source: signal.source,
      kind: signal.kind,
      title: signal.title,
      severity: signal.severity,
      fingerprint: signal.fingerprint,
      occurrenceCount: signal.occurrenceCount,
      decision: signal.decision.kind,
      rule: signal.decision.ruleSnapshot?.condition ?? null,
      dispatch: signal.dispatch,
    }));
  },
});
