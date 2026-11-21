import { env } from "../_generated/server";
import type { NormalizedEvent } from "../signalModel";
import { attributes, firstOf } from "./normalize";
import type { JsonRecord } from "./shared";
import {
  asNumber,
  asRecord,
  asString,
  asTimestamp,
  verifyBodyHmac,
} from "./shared";
import type { VendorAdapter, VendorRequest } from "./types";
import { NormalizeError } from "./types";

// GitHub App webhook (app-level: one URL `/signals/github` and one secret,
// env GITHUB_APP_WEBHOOK_SECRET, for every workspace; `installation.id`
// routes a delivery to the workspace that installed the App). Enabled by
// `bun run setup:github-app` (events `workflow_run` and `issues`; they need
// the Actions and Issues read permissions).
//
// `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of the body>`,
// `X-GitHub-Delivery` (GUID, same on redelivery), `X-GitHub-Event`.
// - workflow_run completed with a failing conclusion -> `ci.failed`,
//   grouped by repo + workflow + branch.
// - issues opened / labeled / reopened -> `issue`, grouped per issue. Rules
//   pick the ones to act on (e.g. `attr labels contains handoff`).
// Everything else (ping, installation, other actions) is dropped.

const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);
const ISSUE_ACTIONS = new Set(["opened", "labeled", "reopened"]);
const MAX_LABELS = 20;

const repoOf = (payload: JsonRecord): string | undefined =>
  asString(asRecord(payload.repository)?.full_name);

const workflowRunEvent = (
  payload: JsonRecord,
  now: number
): NormalizedEvent[] => {
  const run = asRecord(payload.workflow_run);
  const conclusion = asString(run?.conclusion);
  if (
    !run ||
    asString(payload.action) !== "completed" ||
    !conclusion ||
    !FAILED_CONCLUSIONS.has(conclusion)
  ) {
    return [];
  }
  const repository = asRecord(payload.repository);
  const repo = repoOf(payload);
  const workflow =
    firstOf(
      asString(run.name),
      asString(asRecord(payload.workflow)?.name),
      asString(run.path)
    ) ?? "workflow";
  const branch = asString(run.head_branch);
  const defaultBranch = asString(repository?.default_branch);
  const onDefault = branch !== undefined && branch === defaultBranch;
  const runId = asString(run.id);
  return [
    {
      kind: "ci.failed",
      title: `${workflow} failed on ${branch ?? "a detached ref"}`,
      summary: asString(run.display_title),
      severity: onDefault ? "high" : "medium",
      fingerprint: `${repo ?? "repo"}:${asString(run.path) ?? workflow}:${branch ?? ""}`,
      externalId: runId,
      url: asString(run.html_url),
      subject: workflow,
      repo,
      occurredAt:
        asTimestamp(run.updated_at) ?? asTimestamp(run.created_at) ?? now,
      attributes: attributes({
        branch,
        workflow,
        event: asString(run.event),
        runId,
        conclusion,
        attempt: asNumber(run.run_attempt),
        sha: asString(run.head_sha),
        defaultBranch: onDefault,
        actor: asString(asRecord(run.actor)?.login),
      }),
    },
  ];
};

const issueEvent = (payload: JsonRecord, now: number): NormalizedEvent[] => {
  const issue = asRecord(payload.issue);
  const action = asString(payload.action) ?? "";
  // Pull requests come through `pull_request`, but be safe.
  if (!issue || issue.pull_request || !ISSUE_ACTIONS.has(action)) {
    return [];
  }
  const repo = repoOf(payload);
  const number = asNumber(issue.number);
  const labels = (Array.isArray(issue.labels) ? issue.labels : [])
    .map((label) => asString(asRecord(label)?.name))
    .filter((name): name is string => name !== undefined)
    .slice(0, MAX_LABELS);
  return [
    {
      kind: "issue",
      title: asString(issue.title) ?? `Issue #${number ?? "?"}`,
      summary: asString(issue.body),
      severity: "medium",
      fingerprint: `issue:${repo ?? "repo"}#${number ?? asString(issue.id) ?? ""}`,
      externalId: asString(issue.id),
      url: asString(issue.html_url),
      subject: number === undefined ? undefined : `#${number}`,
      repo,
      occurredAt:
        asTimestamp(issue.updated_at) ?? asTimestamp(issue.created_at) ?? now,
      attributes: attributes({
        action,
        labels: labels.join(","),
        label: asString(asRecord(payload.label)?.name),
        number,
        author: asString(asRecord(issue.user)?.login),
        sender: asString(asRecord(payload.sender)?.login),
      }),
    },
  ];
};

export const normalizeGithub = (
  payload: unknown,
  request: Pick<VendorRequest, "headers">,
  now: number
): NormalizedEvent[] => {
  const record = asRecord(payload);
  if (!record) {
    throw new NormalizeError("Expected a GitHub webhook JSON object.");
  }
  switch (request.headers.get("x-github-event")) {
    case "workflow_run":
      return workflowRunEvent(record, now);
    case "issues":
      return issueEvent(record, now);
    default:
      return [];
  }
};

/** `installation.id` of an App delivery (null for ones without, e.g. app-level pings). */
export const githubInstallationId = (payload: unknown): number | null =>
  asNumber(asRecord(asRecord(payload)?.installation)?.id) ?? null;

export const githubAdapter: VendorAdapter = {
  kind: "github",
  app: {
    installationId: githubInstallationId,
    secret: () => env.GITHUB_APP_WEBHOOK_SECRET || undefined,
  },
  verify: (request, secret) =>
    verifyBodyHmac(
      "SHA-256",
      secret,
      request.body,
      request.headers.get("x-hub-signature-256"),
      "sha256="
    ),
  normalize: (payload, request, now) => normalizeGithub(payload, request, now),
  deliveryId: (request) =>
    request.headers.get("x-github-delivery")?.trim() || null,
};
