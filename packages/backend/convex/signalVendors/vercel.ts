import type { NormalizedEvent } from "../signalModel";
import { attributes, firstOf } from "./normalize";
import {
  asRecord,
  asString,
  asTimestamp,
  pick,
  verifyBodyHmac,
} from "./shared";
import type { VendorAdapter } from "./types";
import { NormalizeError } from "./types";
import { vercelSetup, vercelTeardown } from "./vercelSetup";

// Vercel account webhooks. Auto-setup: `POST /v1/webhooks` with the user's
// access token returns the webhook `secret` (Vercel generates it; we store
// it). `x-vercel-signature` = hex HMAC-SHA1 of the raw body keyed by that
// secret. Body `{ id, type, createdAt, payload }`; `id` is the delivery id.
// `deployment.error` (and the legacy `deployment-error`) -> `deploy.failed`,
// grouped by project + target. Other types (e.g. `test-webhook`) are dropped.

const ERROR_TYPES = new Set(["deployment.error", "deployment-error"]);

export const normalizeVercel = (
  payload: unknown,
  now: number
): NormalizedEvent[] => {
  const record = asRecord(payload);
  const type = asString(record?.type);
  if (!(record && type)) {
    throw new NormalizeError("Expected a Vercel webhook body with `type`.");
  }
  if (!ERROR_TYPES.has(type)) {
    return [];
  }
  const body = asRecord(record.payload) ?? {};
  const deployment = asRecord(body.deployment) ?? {};
  const meta = asRecord(deployment.meta) ?? {};
  const projectId = firstOf(
    asString(pick(body, "project.id")),
    asString(body.projectId)
  );
  const name = firstOf(asString(deployment.name), projectId) ?? "deployment";
  const target = asString(body.target) ?? "preview";
  const org = firstOf(
    asString(meta.githubOrg),
    asString(meta.githubCommitOrg),
    asString(meta.gitlabProjectNamespace)
  );
  const repoName = firstOf(
    asString(meta.githubRepo),
    asString(meta.githubCommitRepo),
    asString(meta.gitlabProjectName)
  );
  const branch = firstOf(
    asString(meta.githubCommitRef),
    asString(meta.gitlabCommitRef),
    asString(meta.bitbucketCommitRef)
  );
  const deploymentUrl = asString(deployment.url);
  return [
    {
      kind: "deploy.failed",
      title: `Deployment failed: ${name} (${target})`,
      summary: firstOf(
        asString(meta.githubCommitMessage),
        asString(meta.gitlabCommitMessage)
      ),
      severity: target === "production" ? "high" : "medium",
      fingerprint: `${projectId ?? name}:${target}`,
      externalId: asString(deployment.id),
      url: firstOf(
        asString(pick(body, "links.deployment")),
        deploymentUrl ? `https://${deploymentUrl}` : undefined
      ),
      environment: target,
      subject: name,
      repo: org && repoName ? `${org}/${repoName}` : undefined,
      occurredAt: asTimestamp(record.createdAt) ?? now,
      attributes: attributes({
        project: name,
        projectId,
        target,
        deploymentId: asString(deployment.id),
        branch,
        sha: firstOf(
          asString(meta.githubCommitSha),
          asString(meta.gitlabCommitSha)
        ),
        teamId: asString(pick(body, "team.id")),
      }),
    },
  ];
};

export const vercelAdapter: VendorAdapter = {
  kind: "vercel",
  verify: (request, secret) =>
    verifyBodyHmac(
      "SHA-1",
      secret,
      request.body,
      request.headers.get("x-vercel-signature")
    ),
  normalize: (payload, _request, now) => normalizeVercel(payload, now),
  deliveryId: (_request, payload) => asString(asRecord(payload)?.id) ?? null,
  setup: vercelSetup,
  teardown: vercelTeardown,
};
