/**
 * `bun scripts/signals-e2e.ts`: end-to-end check of signal ingestion against
 * the running local stack (`bun run dev`, Convex HTTP actions on :3211).
 *
 * 1. Seeds a throwaway workspace (`e2e-signals`) through the localhost-guarded
 *    internal action `signalVendors/devSeed:seed`: one source per kind, a
 *    `burst` webhook source and a fake GitHub App installation.
 * 2. Posts the fixtures in packages/backend/tests/fixtures/signals, signed
 *    the way each vendor signs, and checks the HTTP answers: 202 for all 7
 *    kinds, 200 `duplicate` on a redelivery, 401 on a bad signature, 413 on an
 *    oversize body, 429 (+ Retry-After) on a burst.
 * 3. Reads the stored signals (`signalVendors/devSeed:summary`) and checks
 *    their kinds and routing decisions.
 *
 * GitHub deliveries need GITHUB_APP_WEBHOOK_SECRET on the deployment; when it
 * is unset the script sets a temporary one and removes it at the end. No
 * vendor is contacted. Inspect the result with `bunx convex data signals`
 * (in packages/backend).
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "bun";

const ROOT = join(import.meta.dirname, "..");
const BACKEND_DIR = join(ROOT, "packages/backend");
const FIXTURES = join(BACKEND_DIR, "tests/fixtures/signals");
const SITE = process.env.SIGNALS_E2E_SITE_URL ?? "http://127.0.0.1:3211";
const OVERSIZE_BYTES = 300 * 1024;
const BURST_EVENTS = 20;
const BURST_MAX_DELIVERIES = 60;
const PROCESS_WAIT_MS = 3000;

type Kind =
  | "webhook"
  | "posthog"
  | "sentry"
  | "github"
  | "vercel"
  | "linear"
  | "grafana";

interface SeededSource {
  kind: Kind;
  name: string;
  secret: string | null;
  url: string | null;
}

interface Seed {
  githubInstallationId: number;
  organizationId: string;
  sources: SeededSource[];
}

interface SignalSummary {
  decision: string;
  dispatch: string;
  fingerprint: string;
  kind: string;
  occurrenceCount: number;
  rule: string | null;
  severity: string;
  source: Kind;
  title: string;
}

interface Delivery {
  body: string;
  headers: Record<string, string>;
  label: string;
  url: string;
}

const failures: string[] = [];

const check = (ok: boolean, label: string, detail = ""): void => {
  console.log(
    `${ok ? "  ok  " : "  FAIL"} ${label}${detail ? ` (${detail})` : ""}`
  );
  if (!ok) {
    failures.push(label);
  }
};

const convex = async (
  args: string[],
  stdin?: string
): Promise<{ code: number; stdout: string; stderr: string }> => {
  const proc = spawn(["bunx", "convex", ...args], {
    cwd: BACKEND_DIR,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout: stdout.trim(), stderr: stderr.trim() };
};

const convexRun = async <T>(fn: string): Promise<T> => {
  const result = await convex(["run", fn, "{}"]);
  if (result.code !== 0) {
    throw new Error(`convex run ${fn} failed:\n${result.stderr}`);
  }
  return JSON.parse(result.stdout) as T;
};

const fixture = (name: string): string =>
  readFileSync(join(FIXTURES, `${name}.json`), "utf8");

const hmacHex = (algorithm: "sha1" | "sha256", secret: string, data: string) =>
  createHmac(algorithm, secret).update(data).digest("hex");

const post = async (delivery: Delivery): Promise<Response> =>
  await fetch(delivery.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...delivery.headers },
    body: delivery.body,
  });

const sourceOf = (seed: Seed, name: string): SeededSource => {
  const source = seed.sources.find((item) => item.name === name);
  if (!(source?.url && source.secret)) {
    throw new Error(`Seed is missing source "${name}".`);
  }
  return source;
};

// ---- Signed deliveries, one builder per vendor scheme ------------------------------

const webhookDelivery = (
  source: SeededSource,
  body: string,
  idempotencyKey: string
): Delivery => {
  const timestamp = Math.floor(Date.now() / 1000);
  const secret = source.secret ?? "";
  return {
    label: "webhook",
    url: source.url ?? "",
    body,
    headers: {
      "idempotency-key": idempotencyKey,
      "x-handoff-signature": `t=${timestamp},v1=${hmacHex("sha256", secret, `${timestamp}.${body}`)}`,
    },
  };
};

const vendorDeliveries = (seed: Seed, githubSecret: string): Delivery[] => {
  const runId = randomUUID();
  const posthog = sourceOf(seed, "e2e posthog");
  const sentry = sourceOf(seed, "e2e sentry");
  const vercel = sourceOf(seed, "e2e vercel");
  const linear = sourceOf(seed, "e2e linear");
  const grafana = sourceOf(seed, "e2e grafana");
  const webhook = sourceOf(seed, "e2e webhook");

  const posthogBody = JSON.parse(fixture("posthog-issue-created"));
  posthogBody.event.uuid = runId;
  const sentryBody = fixture("sentry-issue-created");
  const vercelBody = JSON.parse(fixture("vercel-deployment-error"));
  vercelBody.id = `e2e-${runId}`;
  const linearBody = JSON.stringify({
    ...JSON.parse(fixture("linear-issue-create")),
    webhookTimestamp: Date.now(),
  });
  const grafanaBody = fixture("grafana-firing");
  const grafanaTimestamp = String(Math.floor(Date.now() / 1000));
  const githubUrl = `${SITE}/signals/github`;
  const github = (event: string, body: string): Delivery => ({
    label: `github ${event}`,
    url: githubUrl,
    body,
    headers: {
      "x-github-event": event,
      "x-github-delivery": randomUUID(),
      "x-hub-signature-256": `sha256=${hmacHex("sha256", githubSecret, body)}`,
    },
  });

  return [
    webhookDelivery(webhook, fixture("webhook-generic"), `e2e-${runId}`),
    {
      label: "posthog",
      url: posthog.url ?? "",
      body: JSON.stringify(posthogBody),
      headers: { authorization: `Bearer ${posthog.secret}` },
    },
    {
      label: "sentry",
      url: sentry.url ?? "",
      body: sentryBody,
      headers: {
        "request-id": `e2e-${runId}`,
        "sentry-hook-resource": "issue",
        "sentry-hook-timestamp": String(Math.floor(Date.now() / 1000)),
        "sentry-hook-signature": hmacHex(
          "sha256",
          sentry.secret ?? "",
          sentryBody
        ),
      },
    },
    github("workflow_run", fixture("github-workflow-run-failed")),
    github("issues", fixture("github-issue-labeled")),
    {
      label: "vercel",
      url: vercel.url ?? "",
      body: JSON.stringify(vercelBody),
      headers: {
        "x-vercel-signature": hmacHex(
          "sha1",
          vercel.secret ?? "",
          JSON.stringify(vercelBody)
        ),
      },
    },
    {
      label: "linear",
      url: linear.url ?? "",
      body: linearBody,
      headers: {
        "linear-delivery": randomUUID(),
        "linear-event": "Issue",
        "linear-signature": hmacHex("sha256", linear.secret ?? "", linearBody),
      },
    },
    {
      label: "grafana",
      url: grafana.url ?? "",
      body: grafanaBody,
      headers: {
        "x-grafana-alerting-timestamp": grafanaTimestamp,
        "x-grafana-alerting-signature": hmacHex(
          "sha256",
          grafana.secret ?? "",
          `${grafanaTimestamp}:${grafanaBody}`
        ),
      },
    },
  ];
};

// ---- Steps ------------------------------------------------------------------------------

/** GITHUB_APP_WEBHOOK_SECRET, set temporarily when missing. */
const ensureGithubSecret = async (): Promise<{
  secret: string;
  temporary: boolean;
}> => {
  const existing = await convex(["env", "get", "GITHUB_APP_WEBHOOK_SECRET"]);
  if (existing.code === 0 && existing.stdout) {
    return { secret: existing.stdout, temporary: false };
  }
  const secret = `e2e_${randomUUID()}`;
  const set = await convex(["env", "set", "GITHUB_APP_WEBHOOK_SECRET"], secret);
  if (set.code !== 0) {
    throw new Error(`Couldn't set GITHUB_APP_WEBHOOK_SECRET:\n${set.stderr}`);
  }
  return { secret, temporary: true };
};

const sendVendorFixtures = async (deliveries: Delivery[]): Promise<void> => {
  console.log("\nSigned fixtures (expect 202):");
  for (const delivery of deliveries) {
    // biome-ignore lint/performance/noAwaitInLoops: one delivery at a time keeps the log readable
    const response = await post(delivery);
    const text = await response.text();
    check(
      response.status === 202,
      delivery.label,
      `${response.status} ${text}`
    );
  }
};

const checkDuplicate = async (delivery: Delivery): Promise<void> => {
  const response = await post(delivery);
  const body = (await response.json()) as { status?: string };
  check(
    response.status === 200 && body.status === "duplicate",
    "redelivery -> 200 duplicate",
    `${response.status} ${JSON.stringify(body)}`
  );
};

const checkBadSignature = async (delivery: Delivery): Promise<void> => {
  const response = await post({
    ...delivery,
    headers: {
      ...delivery.headers,
      "x-vercel-signature": hmacHex("sha1", "wrong-secret", delivery.body),
    },
  });
  check(
    response.status === 401,
    "bad signature -> 401",
    String(response.status)
  );
};

const checkOversize = async (source: SeededSource): Promise<void> => {
  const body = JSON.stringify({
    title: "oversize",
    summary: "x".repeat(OVERSIZE_BYTES),
  });
  const response = await post(webhookDelivery(source, body, randomUUID()));
  check(
    response.status === 413,
    "oversize body -> 413",
    String(response.status)
  );
};

const checkBurst = async (source: SeededSource): Promise<void> => {
  const events = Array.from({ length: BURST_EVENTS }, (_, index) => ({
    title: "burst event",
    fingerprint: "burst",
    attributes: { index },
  }));
  const body = JSON.stringify({ events });
  for (let attempt = 1; attempt <= BURST_MAX_DELIVERIES; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: the token bucket drains in order
    const response = await post(webhookDelivery(source, body, randomUUID()));
    if (response.status === 429) {
      check(
        response.headers.has("retry-after"),
        "burst -> 429 with Retry-After",
        `after ${attempt - 1} deliveries of ${BURST_EVENTS} events, Retry-After ${response.headers.get("retry-after")}`
      );
      return;
    }
    if (response.status !== 202) {
      check(false, "burst -> 429", `unexpected ${response.status}`);
      return;
    }
  }
  check(
    false,
    "burst -> 429",
    `no 429 after ${BURST_MAX_DELIVERIES} deliveries`
  );
};

const EXPECTED: Array<{ kind: string; source: Kind }> = [
  { source: "webhook", kind: "error" },
  { source: "posthog", kind: "error" },
  { source: "sentry", kind: "error" },
  { source: "github", kind: "ci.failed" },
  { source: "github", kind: "issue" },
  { source: "vercel", kind: "deploy.failed" },
  { source: "linear", kind: "issue" },
  { source: "grafana", kind: "alert" },
];

const checkStored = (signals: SignalSummary[]): void => {
  console.log("\nStored signals:");
  for (const signal of signals) {
    console.log(
      `  ${signal.source.padEnd(8)} ${signal.kind.padEnd(14)} ${signal.severity.padEnd(8)} x${signal.occurrenceCount} ${signal.decision}${signal.rule ? ` "${signal.rule}"` : ""} | ${signal.title}`
    );
  }
  console.log("\nStored signals and decisions:");
  for (const expected of EXPECTED) {
    const found = signals.find(
      (signal) =>
        signal.source === expected.source && signal.kind === expected.kind
    );
    check(found !== undefined, `${expected.source} -> ${expected.kind}`);
  }
  const grafana = signals.find((signal) => signal.source === "grafana");
  check(
    grafana?.decision === "matched" &&
      grafana.rule === "e2e: critical Grafana alerts",
    "grafana critical alert matched the e2e rule",
    grafana ? `${grafana.decision} ${grafana.rule ?? ""}` : "missing"
  );
  const burst = signals.find((signal) => signal.fingerprint === "burst");
  check(
    burst !== undefined && burst.occurrenceCount > 1,
    "burst events grouped into one signal",
    burst ? `x${burst.occurrenceCount}` : "missing"
  );
  check(
    signals.every((signal) =>
      ["matched", "unmatched"].includes(signal.decision)
    ),
    "every signal has a routing decision"
  );
};

const main = async (): Promise<void> => {
  const probe = await fetch(`${SITE}/signals/github`, { method: "POST" }).catch(
    () => null
  );
  if (!probe) {
    throw new Error(
      `Nothing answers on ${SITE}. Start the stack with \`bun run dev\`.`
    );
  }
  const github = await ensureGithubSecret();
  try {
    console.log("Seeding the e2e workspace (signalVendors/devSeed:seed)...");
    const seed = await convexRun<Seed>("signalVendors/devSeed:seed");
    const deliveries = vendorDeliveries(seed, github.secret);
    await sendVendorFixtures(deliveries);

    console.log("\nFailure modes:");
    const sentry = deliveries.find((item) => item.label === "sentry");
    const vercel = deliveries.find((item) => item.label === "vercel");
    if (sentry) {
      await checkDuplicate(sentry);
    }
    if (vercel) {
      await checkBadSignature(vercel);
    }
    await checkOversize(sourceOf(seed, "e2e webhook"));
    await checkBurst(sourceOf(seed, "e2e burst"));

    await new Promise((resolve) => setTimeout(resolve, PROCESS_WAIT_MS));
    checkStored(
      await convexRun<SignalSummary[]>("signalVendors/devSeed:summary")
    );
  } finally {
    if (github.temporary) {
      await convex(["env", "remove", "GITHUB_APP_WEBHOOK_SECRET"]);
    }
  }
  console.log(
    failures.length === 0
      ? "\nAll signal e2e checks passed. Inspect: (cd packages/backend && bunx convex data signals)"
      : `\n${failures.length} check(s) failed: ${failures.join(", ")}`
  );
  if (failures.length > 0) {
    process.exit(1);
  }
};

try {
  await main();
} catch (error) {
  console.error(
    `\nError: ${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}
