import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SignalSourceKind } from "../convex/signalModel";
import { normalizeGithub } from "../convex/signalVendors/github";
import { normalizeGrafana } from "../convex/signalVendors/grafana";
import { adapterFor } from "../convex/signalVendors/index";
import { normalizeLinear } from "../convex/signalVendors/linear";
import { VendorHttpError } from "../convex/signalVendors/normalize";
import { normalizePosthog } from "../convex/signalVendors/posthog";
import {
  posthogApiHost,
  posthogFunctionBody,
  posthogProjects,
} from "../convex/signalVendors/posthogSetup";
import { normalizeSentry } from "../convex/signalVendors/sentry";
import type {
  VendorAdapter,
  VendorRequest,
} from "../convex/signalVendors/types";
import { NormalizeError } from "../convex/signalVendors/types";
import { normalizeVercel } from "../convex/signalVendors/vercel";

// Vendor adapters (signalVendors/*): signature schemes checked against
// node:crypto vectors (right secret, wrong secret, missing/stale), and
// normalization of real-shaped payloads (tests/fixtures/signals, built from
// each vendor's documented examples). Auto-setup runs against a stubbed
// fetch; no vendor is contacted.

const SECRET = "whsec_test_9f2c4e1a7b3d5f6081a2b3c4d5e6f708";
const WRONG = "not-the-secret";
const NOW = Date.parse("2026-11-20T14:05:30.000Z");
const FIXTURES = join(import.meta.dir, "fixtures/signals");

const fixture = (name: string): string =>
  readFileSync(join(FIXTURES, `${name}.json`), "utf8");

const hmac = (algorithm: "sha1" | "sha256", secret: string, data: string) =>
  createHmac(algorithm, secret).update(data).digest("hex");

const request = (
  body: string,
  headers: Record<string, string> = {}
): VendorRequest => ({
  body,
  headers: new Headers(headers),
  url: new URL("https://signals.example.com/signals/in/src_test"),
});

const adapter = (kind: SignalSourceKind): VendorAdapter => {
  const found = adapterFor(kind);
  if (!found) {
    throw new Error(`No adapter for ${kind}`);
  }
  return found;
};

const expectVerified = async (
  kind: SignalSourceKind,
  req: VendorRequest,
  secret: string,
  ok: boolean,
  now = NOW
) => {
  const result = await adapter(kind).verify(req, secret, now);
  expect(result.ok).toBe(ok);
};

describe("registry", () => {
  test("every vendor kind has an adapter", () => {
    for (const kind of [
      "posthog",
      "sentry",
      "github",
      "vercel",
      "linear",
      "grafana",
    ] as const) {
      expect(adapterFor(kind)?.kind).toBe(kind);
    }
  });
});

describe("posthog", () => {
  const body = fixture("posthog-issue-created");

  test("verifies the Bearer secret it set on the hog function", async () => {
    await expectVerified(
      "posthog",
      request(body, { authorization: `Bearer ${SECRET}` }),
      SECRET,
      true
    );
    await expectVerified(
      "posthog",
      request(body, { authorization: `Bearer ${WRONG}` }),
      SECRET,
      false
    );
    await expectVerified("posthog", request(body), SECRET, false);
  });

  test("normalizes an issue created event", () => {
    const [event] = normalizePosthog(JSON.parse(body), NOW);
    expect(event).toMatchObject({
      kind: "error",
      title: "New issue: TypeError",
      summary: "Cannot read properties of undefined (reading 'id')",
      severity: "medium",
      fingerprint: "issue:01933b5e-6f10-7000-8a55-c3d2e1f0a9b8",
      externalId: "01933b5e-6f10-7000-8a55-c3d2e1f0a9b8",
      url: "https://us.posthog.com/project/12345/error-tracking/01933b5e-6f10-7000-8a55-c3d2e1f0a9b8",
      environment: "production",
      subject: "Example web",
      occurredAt: Date.parse("2026-11-20T14:03:11.900Z"),
    });
    expect(event?.attributes).toMatchObject({
      status: "new",
      exceptionType: "TypeError",
      projectId: "12345",
    });
    expect(adapter("posthog").deliveryId(request(body), JSON.parse(body))).toBe(
      "01933b5e-7c2a-7f3e-9d41-5b8f2c6a1e07"
    );
  });

  test("spiking issues are high severity with counts", () => {
    const payload = JSON.parse(body);
    payload.event.event = "$error_tracking_issue_spiking";
    payload.event.properties = {
      name: "TypeError",
      fingerprint: "c0ffee",
      current_bucket_value: 240,
      computed_baseline: 12,
    };
    const [event] = normalizePosthog(payload, NOW);
    expect(event?.severity).toBe("high");
    expect(event?.title).toBe("Issue spiking: TypeError");
    // No $exception_issue_id on spiking events: the issue id is distinct_id.
    expect(event?.fingerprint).toBe(
      "issue:01933b5e-6f10-7000-8a55-c3d2e1f0a9b8"
    );
    expect(event?.attributes).toMatchObject({ count: 240, baseline: 12 });
  });

  test("rejects bodies without an event", () => {
    expect(() => normalizePosthog({ hello: "world" }, NOW)).toThrow(
      NormalizeError
    );
  });

  test("hog function body uses the webhook template and secret headers", () => {
    const fn = posthogFunctionBody(
      "https://x.example.com/signals/in/a",
      SECRET
    );
    expect(fn.type).toBe("internal_destination");
    expect(fn.template_id).toBe("template-webhook");
    expect(fn.filters.events.map((item) => item.id)).toEqual([
      "$error_tracking_issue_created",
      "$error_tracking_issue_reopened",
      "$error_tracking_issue_spiking",
    ]);
    expect(fn.inputs.secret_headers.value.Authorization).toBe(
      `Bearer ${SECRET}`
    );
    expect(JSON.stringify(fn.inputs.headers)).not.toContain(SECRET);
  });

  test("API host: app host from ingestion host, https only", () => {
    expect(posthogApiHost(undefined)).toBe("https://us.posthog.com");
    expect(posthogApiHost("eu.i.posthog.com")).toBe("https://eu.posthog.com");
    expect(posthogApiHost("https://posthog.acme.dev/")).toBe(
      "https://posthog.acme.dev"
    );
    expect(() => posthogApiHost("http://posthog.acme.dev")).toThrow();
  });
});

describe("sentry", () => {
  const issueBody = fixture("sentry-issue-created");
  const alertBody = fixture("sentry-event-alert");
  const signed = (body: string, resource: string, secret = SECRET) =>
    request(body, {
      "sentry-hook-resource": resource,
      "sentry-hook-signature": hmac("sha256", secret, body),
      "sentry-hook-timestamp": String(Math.floor(NOW / 1000)),
      "request-id": "c1b2a3d4-0000-4000-8000-000000000001",
    });

  test("verifies Sentry-Hook-Signature (HMAC-SHA256 of the body)", async () => {
    await expectVerified("sentry", signed(issueBody, "issue"), SECRET, true);
    await expectVerified(
      "sentry",
      signed(issueBody, "issue", WRONG),
      SECRET,
      false
    );
    await expectVerified(
      "sentry",
      signed(`${issueBody} `, "issue"),
      WRONG,
      false
    );
    await expectVerified("sentry", request(issueBody), SECRET, false);
  });

  test("normalizes a created issue", () => {
    const req = signed(issueBody, "issue");
    const [event] = normalizeSentry(JSON.parse(issueBody), req, NOW);
    expect(event).toMatchObject({
      kind: "error",
      title: "ConnectionError: database connection refused",
      summary: "app.db.pool in acquire",
      severity: "high",
      fingerprint: "issue:1234567890",
      externalId: "1234567890",
      url: "https://example-org.sentry.io/issues/1234567890/",
      subject: "api",
    });
    expect(event?.attributes).toMatchObject({
      status: "new",
      shortId: "API-1Y",
      count: 3,
    });
    expect(adapter("sentry").deliveryId(req, null)).toBe(
      "c1b2a3d4-0000-4000-8000-000000000001"
    );
  });

  test("an issue alert groups with its issue and carries the environment", () => {
    const [event] = normalizeSentry(
      JSON.parse(alertBody),
      signed(alertBody, "event_alert"),
      NOW
    );
    expect(event).toMatchObject({
      kind: "error",
      fingerprint: "issue:1234567890",
      environment: "production",
      severity: "high",
    });
    expect(event?.attributes).toMatchObject({
      status: "alert",
      rule: "Send to Handoff",
      release: "api@2026.11.20",
    });
  });

  test("ignores resolved issues and other resources", () => {
    const resolved = JSON.parse(issueBody);
    resolved.action = "resolved";
    expect(normalizeSentry(resolved, signed(issueBody, "issue"), NOW)).toEqual(
      []
    );
    expect(
      normalizeSentry(
        { action: "created", data: { installation: {} } },
        signed("{}", "installation"),
        NOW
      )
    ).toEqual([]);
  });

  test("metric alerts: critical and warning, not resolved", () => {
    const payload = {
      action: "critical",
      data: {
        metric_alert: {
          id: "771",
          alert_rule: { id: "42", name: "p95 latency", environment: "prod" },
          date_started: "2026-11-20T14:00:00Z",
        },
        description_title: "Critical: p95 latency above 2s",
        description_text: "p95 is 2.4s in the last 10 minutes",
        web_url: "https://example-org.sentry.io/alerts/rules/details/42/",
      },
    };
    const req = signed(JSON.stringify(payload), "metric_alert");
    const [event] = normalizeSentry(payload, req, NOW);
    expect(event).toMatchObject({
      kind: "alert",
      severity: "critical",
      fingerprint: "metric_alert:42",
      environment: "prod",
    });
    expect(
      normalizeSentry({ ...payload, action: "resolved" }, req, NOW)
    ).toEqual([]);
  });
});

describe("github", () => {
  const runBody = fixture("github-workflow-run-failed");
  const issueBody = fixture("github-issue-labeled");
  const signed = (body: string, event: string, secret = SECRET) =>
    request(body, {
      "x-github-event": event,
      "x-github-delivery": "72d3162e-cc78-11e3-81ab-4c9367dc0958",
      "x-hub-signature-256": `sha256=${hmac("sha256", secret, body)}`,
    });

  test("verifies X-Hub-Signature-256", async () => {
    await expectVerified(
      "github",
      signed(runBody, "workflow_run"),
      SECRET,
      true
    );
    await expectVerified(
      "github",
      signed(runBody, "workflow_run", WRONG),
      SECRET,
      false
    );
    // GitHub's documented test vector.
    const vector = request("Hello, World!", {
      "x-hub-signature-256":
        "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
    });
    await expectVerified("github", vector, "It's a Secret to Everybody", true);
  });

  test("routes by installation id", () => {
    expect(adapter("github").app?.installationId(JSON.parse(runBody))).toBe(
      55_501_234
    );
    expect(adapter("github").app?.installationId({ zen: "hi" })).toBeNull();
  });

  test("a failed workflow run on the default branch", () => {
    const req = signed(runBody, "workflow_run");
    const [event] = normalizeGithub(JSON.parse(runBody), req, NOW);
    expect(event).toMatchObject({
      kind: "ci.failed",
      title: "CI failed on main",
      summary: "fix: retry flaky upload",
      severity: "high",
      fingerprint: "acme/web:.github/workflows/ci.yml:main",
      externalId: "11928374650",
      url: "https://github.com/acme/web/actions/runs/11928374650",
      repo: "acme/web",
      occurredAt: Date.parse("2026-11-20T13:57:44Z"),
    });
    expect(event?.attributes).toMatchObject({
      branch: "main",
      workflow: "CI",
      event: "push",
      conclusion: "failure",
    });
    expect(adapter("github").deliveryId(req, null)).toBe(
      "72d3162e-cc78-11e3-81ab-4c9367dc0958"
    );
  });

  test("successful or in-progress runs are dropped", () => {
    const payload = JSON.parse(runBody);
    payload.workflow_run.conclusion = "success";
    const req = signed(runBody, "workflow_run");
    expect(normalizeGithub(payload, req, NOW)).toEqual([]);
    payload.action = "in_progress";
    payload.workflow_run.conclusion = null;
    expect(normalizeGithub(payload, req, NOW)).toEqual([]);
  });

  test("a labeled issue", () => {
    const [event] = normalizeGithub(
      JSON.parse(issueBody),
      signed(issueBody, "issues"),
      NOW
    );
    expect(event).toMatchObject({
      kind: "issue",
      title: "Checkout button does nothing on Safari",
      fingerprint: "issue:acme/web#317",
      url: "https://github.com/acme/web/issues/317",
      repo: "acme/web",
      subject: "#317",
    });
    expect(event?.attributes).toMatchObject({
      action: "labeled",
      labels: "bug,handoff",
      label: "handoff",
      number: 317,
    });
  });

  test("pings and other events are dropped", () => {
    expect(
      normalizeGithub(
        { zen: "Keep it logically awesome." },
        signed("{}", "ping"),
        NOW
      )
    ).toEqual([]);
    const closed = { ...JSON.parse(issueBody), action: "closed" };
    expect(normalizeGithub(closed, signed("{}", "issues"), NOW)).toEqual([]);
  });
});

describe("vercel", () => {
  const body = fixture("vercel-deployment-error");

  test("verifies x-vercel-signature (HMAC-SHA1 of the body)", async () => {
    await expectVerified(
      "vercel",
      request(body, { "x-vercel-signature": hmac("sha1", SECRET, body) }),
      SECRET,
      true
    );
    await expectVerified(
      "vercel",
      request(body, { "x-vercel-signature": hmac("sha1", WRONG, body) }),
      SECRET,
      false
    );
    // A SHA-256 digest of the right secret is still wrong.
    await expectVerified(
      "vercel",
      request(body, { "x-vercel-signature": hmac("sha256", SECRET, body) }),
      SECRET,
      false
    );
  });

  test("normalizes deployment.error", () => {
    const payload = JSON.parse(body);
    const [event] = normalizeVercel(payload, NOW);
    expect(event).toMatchObject({
      kind: "deploy.failed",
      title: "Deployment failed: web (production)",
      summary: "feat: new pricing page",
      severity: "high",
      fingerprint: "prj_Qw3Er4Ty5Ui6Op7As8Df9Gh0Jk:production",
      externalId: "dpl_7Hq2Lr9WbXk4MnPz3Yt6Vc8Ds1Fa",
      url: "https://vercel.com/acme/web/7Hq2Lr9WbXk4MnPz3Yt6Vc8Ds1Fa",
      environment: "production",
      repo: "acme/web",
      occurredAt: 1_795_701_600_123,
    });
    expect(event?.attributes).toMatchObject({
      target: "production",
      branch: "main",
      deploymentId: "dpl_7Hq2Lr9WbXk4MnPz3Yt6Vc8Ds1Fa",
    });
    expect(adapter("vercel").deliveryId(request(body), payload)).toBe(
      "uDWhsT9hcvDE7RuGWjBtH6pD"
    );
  });

  test("preview failures are medium; other types are dropped", () => {
    const payload = JSON.parse(body);
    payload.payload.target = null;
    expect(normalizeVercel(payload, NOW)[0]).toMatchObject({
      severity: "medium",
      environment: "preview",
    });
    expect(
      normalizeVercel({ ...payload, type: "deployment.succeeded" }, NOW)
    ).toEqual([]);
  });
});

describe("linear", () => {
  const raw = fixture("linear-issue-create");
  const at = (timestamp: number) =>
    JSON.stringify({ ...JSON.parse(raw), webhookTimestamp: timestamp });
  const signed = (body: string, secret = SECRET) =>
    request(body, {
      "linear-signature": hmac("sha256", secret, body),
      "linear-delivery": "234d1a4e-b617-4388-90fe-adc3633d6b72",
      "linear-event": "Issue",
    });

  test("verifies Linear-Signature and a fresh webhookTimestamp", async () => {
    const fresh = at(NOW - 5000);
    await expectVerified("linear", signed(fresh), SECRET, true);
    await expectVerified("linear", signed(fresh, WRONG), SECRET, false);
    // Stale: more than 60s old (replay), even with a valid signature.
    const stale = at(NOW - 61_000);
    await expectVerified("linear", signed(stale), SECRET, false);
  });

  test("normalizes a created issue", () => {
    const req = signed(raw);
    const [event] = normalizeLinear(JSON.parse(raw), NOW);
    expect(event).toMatchObject({
      kind: "issue",
      title: "Export to CSV drops the last row",
      severity: "high",
      fingerprint: "issue:8f1b6c2e-3d4a-4e5f-9a0b-1c2d3e4f5a6b",
      url: "https://linear.app/acme/issue/ENG-412/export-to-csv-drops-the-last-row",
      subject: "ENG-412",
    });
    expect(event?.attributes).toMatchObject({
      action: "create",
      team: "ENG",
      labels: "Bug",
      priority: "High",
      state: "Todo",
    });
    expect(adapter("linear").deliveryId(req, null)).toBe(
      "234d1a4e-b617-4388-90fe-adc3633d6b72"
    );
  });

  test("updates count only when labels changed; other types are dropped", () => {
    const payload = JSON.parse(raw);
    expect(
      normalizeLinear(
        { ...payload, action: "update", updatedFrom: { title: "x" } },
        NOW
      )
    ).toEqual([]);
    expect(
      normalizeLinear(
        { ...payload, action: "update", updatedFrom: { labelIds: [] } },
        NOW
      )
    ).toHaveLength(1);
    expect(normalizeLinear({ ...payload, type: "Comment" }, NOW)).toEqual([]);
  });
});

describe("grafana", () => {
  const body = fixture("grafana-firing");
  const seconds = String(Math.floor(NOW / 1000));
  const signed = (timestamp: string | null, secret = SECRET) =>
    request(body, {
      "x-grafana-alerting-signature": hmac(
        "sha256",
        secret,
        timestamp ? `${timestamp}:${body}` : body
      ),
      ...(timestamp ? { "x-grafana-alerting-timestamp": timestamp } : {}),
    });

  test("verifies the HMAC with and without a timestamp header", async () => {
    await expectVerified("grafana", signed(seconds), SECRET, true);
    await expectVerified("grafana", signed(null), SECRET, true);
    await expectVerified("grafana", signed(seconds, WRONG), SECRET, false);
    const stale = String(Math.floor(NOW / 1000) - 6 * 60);
    await expectVerified("grafana", signed(stale), SECRET, false);
  });

  test("falls back to Authorization: Bearer", async () => {
    await expectVerified(
      "grafana",
      request(body, { authorization: `Bearer ${SECRET}` }),
      SECRET,
      true
    );
    await expectVerified("grafana", request(body), SECRET, false);
  });

  test("one event per firing alert", () => {
    const [event] = normalizeGrafana(JSON.parse(body), NOW);
    expect(event).toMatchObject({
      kind: "alert",
      title: "HighErrorRate: 5xx rate above 5% on api",
      severity: "critical",
      fingerprint: "alert:57c6d9296de2ad39",
      environment: "production",
      subject: "api",
      url: "https://grafana.example.com/d/api-overview?orgId=1&viewPanel=4",
      occurredAt: Date.parse("2026-11-20T14:00:00Z"),
    });
    expect(event?.attributes).toMatchObject({
      alertname: "HighErrorRate",
      status: "firing",
      "label.service": "api",
    });
    const resolved = JSON.parse(body);
    resolved.alerts[0].status = "resolved";
    expect(normalizeGrafana(resolved, NOW)).toEqual([]);
  });

  test("delivery id: timestamp + body hash", () => {
    const grafana = adapter("grafana");
    const first = grafana.deliveryId(signed(seconds), null);
    expect(first).toBe(grafana.deliveryId(signed(seconds), null));
    expect(first).not.toBe(grafana.deliveryId(signed("1"), null));
  });
});

describe("auto-setup", () => {
  const realFetch = globalThis.fetch;
  const calls: Array<{ init: RequestInit; url: string }> = [];
  const stub = (status: number, body: unknown) => {
    globalThis.fetch = ((url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as typeof fetch;
  };
  const API_TOKEN = "phx_secret_api_key_value";
  const URL_ = "https://abc.trycloudflare.com/signals/in/src_test";

  const headerOf = (index: number, name: string): string | undefined =>
    (calls[index]?.init.headers as Record<string, string> | undefined)?.[name];

  afterEach(() => {
    globalThis.fetch = realFetch;
    calls.length = 0;
  });

  test("posthog creates a hog function and soft-deletes it", async () => {
    const posthog = adapter("posthog");
    stub(201, { id: "0193aaaa-bbbb" });
    const result = await posthog.setup?.({
      apiToken: API_TOKEN,
      config: { host: "https://eu.posthog.com", projectId: "12345" },
      secret: SECRET,
      url: URL_,
    });
    expect(result?.externalId).toBe("0193aaaa-bbbb");
    expect(calls[0]?.url).toBe(
      "https://eu.posthog.com/api/projects/12345/hog_functions/"
    );
    expect(headerOf(0, "authorization")).toBe(`Bearer ${API_TOKEN}`);
    stub(200, {});
    await posthog.teardown?.({
      apiToken: API_TOKEN,
      config: { host: "https://eu.posthog.com", projectId: "12345" },
      externalId: "0193aaaa-bbbb",
    });
    expect(calls[1]?.init.method).toBe("PATCH");
    expect(calls[1]?.init.body).toBe(JSON.stringify({ deleted: true }));
  });

  const route = (routes: Record<string, [number, unknown]>) => {
    globalThis.fetch = ((url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      const [status, body] = routes[String(url)] ?? [401, { detail: "no" }];
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as typeof fetch;
  };
  const EU_ORGS = "https://eu.posthog.com/api/organizations/?limit=200";
  const US_ORGS = "https://us.posthog.com/api/organizations/?limit=200";

  test("posthog sign-in finds the token's region and lists its projects", async () => {
    route({
      [EU_ORGS]: [200, { results: [{ id: "org-1", name: "Acme" }] }],
      "https://eu.posthog.com/api/organizations/org-1/projects/?limit=200": [
        200,
        { results: [{ id: 42, name: "Web" }, { id: 43 }] },
      ],
    });
    const result = await posthogProjects(API_TOKEN);
    expect(result).toEqual({
      host: "https://eu.posthog.com",
      projects: [
        { id: "42", name: "Web", organization: "Acme" },
        { id: "43", name: "43", organization: "Acme" },
      ],
    });
    expect(calls.map((call) => call.url)).toContain(US_ORGS);
    expect(headerOf(0, "authorization")).toBe(`Bearer ${API_TOKEN}`);
  });

  test("posthog sign-in reports the home region's refusal", async () => {
    route({ [US_ORGS]: [403, { detail: "missing scope organization:read" }] });
    const error = await posthogProjects(API_TOKEN).catch(
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(VendorHttpError);
    expect((error as VendorHttpError).status).toBe(403);
    expect((error as Error).message).toContain("missing scope");
    expect((error as Error).message).not.toContain(API_TOKEN);
  });

  test("setup errors carry the status (401 = refresh and retry)", async () => {
    stub(401, { detail: "token expired" });
    const error = await adapter("posthog")
      .setup?.({
        apiToken: API_TOKEN,
        config: { projectId: "12345" },
        secret: SECRET,
        url: URL_,
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(VendorHttpError);
    expect((error as VendorHttpError).status).toBe(401);
  });

  test("setup errors never include the API key", async () => {
    stub(403, { detail: "permission denied" });
    const error = await adapter("posthog")
      .setup?.({
        apiToken: API_TOKEN,
        config: { projectId: "12345" },
        secret: SECRET,
        url: URL_,
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("HTTP 403");
    expect((error as Error).message).not.toContain(API_TOKEN);
  });

  test("vendors need a public https URL", async () => {
    stub(200, {});
    const errors = await Promise.all(
      (["posthog", "vercel", "linear"] as const).map((kind) =>
        adapter(kind)
          .setup?.({
            apiToken: API_TOKEN,
            config: { projectId: "1" },
            secret: SECRET,
            url: "http://127.0.0.1:3211/signals/in/src_test",
          })
          .catch((caught: unknown) => caught)
      )
    );
    for (const error of errors) {
      expect(error).toBeInstanceOf(Error);
    }
    expect(calls).toHaveLength(0);
  });

  test("vercel stores the secret Vercel generates", async () => {
    stub(200, { id: "account_hook_1", secret: "vercel-generated" });
    const result = await adapter("vercel").setup?.({
      apiToken: API_TOKEN,
      config: { teamId: "team_abc", projectIds: "prj_1, prj_2" },
      secret: SECRET,
      url: URL_,
    });
    expect(result).toMatchObject({
      externalId: "account_hook_1",
      signingSecret: "vercel-generated",
    });
    expect(calls[0]?.url).toBe(
      "https://api.vercel.com/v1/webhooks?teamId=team_abc"
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      url: URL_,
      events: ["deployment.error"],
      projectIds: ["prj_1", "prj_2"],
    });
  });

  test("linear passes our secret to webhookCreate", async () => {
    stub(200, {
      data: { webhookCreate: { success: true, webhook: { id: "wh_1" } } },
    });
    const result = await adapter("linear").setup?.({
      apiToken: API_TOKEN,
      config: {},
      secret: SECRET,
      url: URL_,
    });
    expect(result?.externalId).toBe("wh_1");
    const sent = JSON.parse(String(calls[0]?.init.body));
    expect(sent.variables.input).toMatchObject({
      url: URL_,
      secret: SECRET,
      resourceTypes: ["Issue"],
      allPublicTeams: true,
    });
    expect(headerOf(0, "authorization")).toBe(API_TOKEN);
  });

  test("linear surfaces GraphQL errors", async () => {
    stub(200, { errors: [{ message: "Webhook URL already registered" }] });
    await expect(
      adapter("linear").setup?.({
        apiToken: API_TOKEN,
        config: {},
        secret: SECRET,
        url: URL_,
      })
    ).rejects.toThrow("already registered");
  });
});
