# Signals design

Inbound events from webhooks and integrations become **signals**: stored, deduplicated/grouped, matched against the lead orchestrator's routing rules, and the decision recorded. Orchestrators don't run yet; the future runtime consumes `signals` with `dispatch: "pending"`. Related: `docs/team-data-model.md` (orchestrators, roles, `orchestratorRules`).

Findings that shaped this: GitHub App webhooks are not enabled yet (`scripts/setup-github-app.ts` sets `hook_attributes.active: false`, `default_events: []`, and no handler exists), and there is no `crons.ts` yet.

## 1. Sources

| Source             | Connect                                                                    | Auto-create                                                                                                                                                           | Verify                                                                                                                      | Idempotency / fingerprint                                                |
| ------------------ | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Generic webhook    | Copy URL + secret                                                          | n/a                                                                                                                                                                   | `Authorization: Bearer <secret>` or `X-Handoff-Signature: t=<unix>,v1=<hex>` = HMAC-SHA256(`${t}.${body}`), 5 min tolerance | `Idempotency-Key` header, else body `fingerprint`, else hash(kind+title) |
| PostHog (flagship) | Sign in with PostHog (integration OAuth), pick a project; API key fallback | Yes: one hog function `internal_destination` (webhook template) on `$error_tracking_issue_created`, `$error_tracking_issue_reopened`, `$error_tracking_issue_spiking` | Bearer header we set in the function inputs (PostHog doesn't sign)                                                          | event uuid / `$exception_issue_id`                                       |
| Sentry             | Internal integration: paste our URL, paste back Client Secret              | No                                                                                                                                                                    | `Sentry-Hook-Signature` = HMAC-SHA256 hex of raw body                                                                       | `Request-ID` / issue id                                                  |
| GitHub             | Existing GitHub App install                                                | Yes (App-level webhook)                                                                                                                                               | `X-Hub-Signature-256` with env `GITHUB_APP_WEBHOOK_SECRET`                                                                  | `X-GitHub-Delivery` / `repo:workflow:branch` or issue id                 |
| Vercel             | Access token + team                                                        | Yes: `POST /v1/webhooks` returns `secret`                                                                                                                             | `x-vercel-signature` = HMAC-SHA1 hex                                                                                        | body `id` / `project:target`                                             |
| Linear             | API key (admin)                                                            | Yes: `webhookCreate`                                                                                                                                                  | `Linear-Signature` HMAC-SHA256 hex; `webhookTimestamp` within 60s                                                           | `Linear-Delivery` / issue id                                             |
| Grafana            | Paste URL + secret into a webhook contact point                            | No                                                                                                                                                                    | `X-Grafana-Alerting-Signature` HMAC-SHA256 with timestamp header, or Bearer                                                 | timestamp + body hash / `alerts[].fingerprint`                           |

Coverage: PostHog + Sentry = errors, GitHub = failed `workflow_run` and labeled issues, Vercel = `deployment.error`, Linear = human-filed work, Grafana = infra alerts.

Normalized event: `kind, title, summary, severity, fingerprint, externalId, url, environment, subject, repo, occurredAt, attributes`.

Verify before coding: PostHog webhook template input keys (read from the hog function template API) and whether PostHog rejects `http://` URLs; whether Linear `webhookCreate` accepts a `secret`; the GitHub App permission needed for `workflow_run`.

Docs: [PostHog alerts](https://posthog.com/docs/error-tracking/alerts), [Sentry webhooks](https://docs.sentry.io/organization/integrations/integration-platform/webhooks/), [GitHub validation](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries), [GitHub headers](https://docs.github.com/en/webhooks/webhook-events-and-payloads), [Vercel webhooks](https://vercel.com/docs/webhooks/webhooks-api), [Vercel create](https://vercel.com/docs/rest-api/reference/endpoints/webhooks/creates-a-webhook), [Linear](https://linear.app/developers/webhooks), [Grafana](https://grafana.com/docs/grafana/latest/alerting/configure-notifications/manage-contact-points/integrations/webhook-notifier/).

## 2. Data model (`signalModel.ts` holds validators, `teamModel.ts` pattern)

- **`signalSources`**: `organizationId, kind, name, publicId, status (active|paused|needs-setup|error), setup {mode, externalId?, error?}, config, lastEventAt?, createdBy`. Indexes `by_publicId`, `by_organizationId_and_kind`. Max 50 per workspace.
- **`signalSourceSecrets`**: `sourceId, signingSecretEnc, apiTokenEnc?, keyVersion`. Encrypted with `encryptSecret` (HMAC needs plaintext). Never returned by public queries.
- **`signalEvents`** (append-only, TTL 7 days): `sourceId, deliveryId, receivedAt, normalized, payloadExcerpt (16KB cap), signalId?, state`. Indexes `by_sourceId_and_deliveryId`, `by_signalId_and_receivedAt`, `by_receivedAt`.
- **`signals`**: normalized fields + `firstSeenAt, lastSeenAt, occurrenceCount, status (open|acknowledged|ignored|resolved), payloadExcerpt (8KB), decision, dispatch (pending|none)`.
  - `decision`: `{ kind: matched|unmatched|manual, ruleId?, orchestratorId?, action?, assignRoleId?, routeToOrchestratorId?, ruleSnapshot?, candidateRuleIds?, decidedAt }`.
  - Indexes: `by_sourceId_and_fingerprint`, `by_organizationId_and_lastSeenAt`, `by_organizationId_and_status_and_lastSeenAt`, `by_organizationId_and_source_and_lastSeenAt`, `by_organizationId_and_dispatch`, `by_lastSeenAt`.
- **Grouping** by source + fingerprint: open/acknowledged and seen within 24h -> increment count; ignored -> increment, stay ignored; resolved or stale -> new signal, re-matched.
- **Limits:** 256KB body, 20 events per delivery, token bucket `signalIngest` per source (600/min) and per workspace.
- **Retention:** hourly cron (`crons.ts`), batches of 200, self-rescheduling: events 7 days, closed signals 90 days. Workspace delete via `signalCleanup.ts` (batched).
- **Rules:** extend the rule source validator with `webhook | vercel | linear | grafana`. Keep `condition` as the human label and add optional `match: { all: Clause[] }`, Clause = `{ field: kind|severity|environment|title|subject|repo|occurrences|attr, key?, op: eq|neq|in|contains|gte|lte|exists, value? }`, max 8 clauses, no regex. Rules without `match` (existing seeds) never auto-match; they're recorded as `candidateRuleIds` for the future LLM orchestrator. Add `match` to seeds that can express one. Only the lead's enabled rules are evaluated at ingest, by position, first match wins.

## 3. Ingestion

Routes: `POST /signals/in/<publicId>` (`pathPrefix`) and `POST /signals/github` (routed by `installation.id`; needs a `by_installationId` index on the GitHub installation table).

1. HTTP action: size check (413), source lookup (404), constant-time verify + timestamp tolerance (401), normalize with pure functions.
2. `ingest` internal mutation: rate limit (429 + `Retry-After`), dedupe on delivery id (200 `{ status: "duplicate" }`), insert `signalEvents`, schedule `process`. Responds 202.
3. `process` internal mutation: upsert the group, match rules, write the decision.

Paused sources: 202 and drop. `lastEventAt` patched at most once a minute.

## 4. Functions and permissions

- `signals.ts`: `list({ status?, source?, severity?, paginationOpts })`, `get({ id })` (with recent events), `stats({})`, `setStatus({ id, status })`.
- `signalSources.ts`: `list`, `create({ kind, name, config })` -> `{ id, url, secret }` (secret shown once), `rotateSecret`, `setStatus`, `remove`, `sendTest({ id })`; actions `connectPosthog({ host, projectId, apiKey })`, `connectVercel`, `connectLinear`.
- PostHog OAuth: `posthogProjectOptions({ connectionId })` -> `{ host, projects }` and `connectPosthogWithIntegration({ connectionId, host, projectId })`. They reuse the PostHog integration's OAuth connection (`integrationOAuth.ts`, all advertised scopes incl. `project:read`, `organization:read`, `hog_function:write`); PostHog's REST API accepts that token (its MCP server calls the API with it). The home cloud is found by asking `us.` and `eu.posthog.com` (only the home region knows the token). The source stores the connection id (`signalSourceSecrets.integrationConnectionId`), not a token; teardown gets a fresh token through `integrationTokens.accessTokenFor` (refresh, one retry on 401).
- Internal: `forIngest`, `ingest`, `process`, `saveSetup`, `teardownVendor`, `sweep`.
- Permissions: new capability `signal:manage` for sources (admins/owners by default; migrate existing workspaces' roles). Reads: any member. Triage (`setStatus`) needs `thread:create`.

## 5. Web

- Signals page keeps its layout; `mock-signals.ts` -> `lib/signals.ts`. The detail sheet shows the decision (rule, action, role/orchestrator); trend/reasoning/thread show "No activity yet".
- "Feed | Sources" tab on Signals (not the Integrations page, which is outbound MCP tools). Each source: copy URL and secret (secret shown once), status + last event, "Send test event". Guided auto-setup for PostHog, Vercel, Linear. Integration sheets for PostHog/Sentry/Linear cross-link to "Send signals".
- Rule editor (`triage-rules.tsx`): new sources + clause builder.

## 6. Testing

- Unit (`bun test`, `tests/fake-db.ts`): signature vectors, per-vendor fixtures, matcher, grouping, idempotency.
- E2E `scripts/signals-e2e.ts`: seed sources via a localhost-guarded internal function (`bunx convex run`), post signed fixtures for all 7 kinds to `http://127.0.0.1:3211`, assert 202 / duplicate / 401 / 413 / 429 and stored decisions.
- Real vendors: opt-in `bun run dev --tunnel` (cloudflared quick tunnel) sets optional env `SIGNALS_PUBLIC_URL`. Default dev stays tunnel-free; the UI hints "vendors can't reach localhost" and disables auto-setup.

## 7. Build split

Shared interface (task A lands first): `signalModel.ts` (validators, `NormalizedEvent`, view types) + function signatures above.

- **A, core backend:** `schema.ts`, `signalModel.ts`, `signals.ts`, `signalSources.ts`, `signalIngest.ts`, `signalMatch.ts`, `signalCleanup.ts`, `crons.ts`, `http.ts`, `ratelimits.ts`, `permissions.ts`, `teamModel.ts`, `teamSeed.ts`, `workspaces.ts`, unit tests.
- **B, vendors:** `signalVendors/*` (normalizers, verifiers, auto-setup actions), GitHub App webhook enablement (`github*.ts`, `scripts/setup-github-app.ts`), fixtures, e2e script, `scripts/dev.ts` tunnel flag, README.
- **C, web:** `routes/_app/signals.tsx`, `components/signals/*`, `lib/signals.ts`, `triage-rules.tsx`, `team-types.ts`.
