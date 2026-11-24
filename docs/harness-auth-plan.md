# Harness auth plan (Phase 1)

Handoff doc for a fresh Claude Code session. Read top to bottom before doing anything. No secrets live in this file.

**Current model (2026-11-21): section 9, "Single-token model".** Claude, GitHub Copilot and Cursor each connect with one static token; Codex is parked. Sections 2-7 describe how Phase 1 got there (per-user Claude container login, Codex device code) and are kept as history; where they disagree with section 9, section 9 wins.

Visual explainer: https://claude.ai/artifact/31gBLMLMKkyGtz65TwdTFY

## 0. How to work

- The main session only coordinates. Delegate all research, exploration, implementation and testing to subagents. Pick the model per task: `haiku` for lookups, `sonnet` for routine implementation, `opus`/`fable` for hard reasoning and design. Run independent agents in parallel.
- Keep replies to the user short, plain and human. No walls of text.
- Follow the repo `AGENTS.md`: load matching TanStack Intent skills, read `packages/backend/AGENTS.md` and `packages/backend/convex/_generated/ai/guidelines.md` before touching Convex, use Ultracite/Biome (`bunx ultracite fix`), follow `DESIGN.md` for UI. Never hand-edit `convex/_generated`.
- In the UI, show the signed-in user's real name and avatar, never "You".
- Work directly on `main` and push to `main` (no feature branches or PRs; nothing is in production).

## 1. Product context

- Handoff is a Linear-like workspace for handing work to AI agents.
- A **thread** is the unit of work. An **orchestrator** (our backend, our API key; not in scope now) plans and delegates to **worker agents**.
- Each worker runs a real coding harness (Claude Code, Codex, ...) in a sandbox VM.
- The UI is mostly mock today: `apps/web/src/lib/mock-*.ts`, `apps/web/src/lib/harnesses-mock.ts`.

## 2. Scope of this phase (Phase 1: harness auth)

- Make "Connect" real for **Claude Code** and **Codex** only.
- Every other harness (`gemini-cli`, `cursor`, `github-copilot`, `opencode`, `grok-build`, `cline`, `acp`, `codex-cloud`, `devin`) gets `availability: "coming-soon"` in `apps/web/src/lib/harness-catalog.ts`. This concept already exists: badge, dimmed card, "Notify me".
- Login runs through the vendor's official, unmodified CLI inside a Cloudflare Container that our backend drives. The user never sees a terminal.
- Users connect their own subscription (Claude Pro/Max, ChatGPT plan), not API keys. This is a user decision.
- Phase 2 (later): run real agent sessions in containers, R2 workspace snapshots, streaming transcripts. Orchestrator later still (AI SDK or LangGraph inside a `ThreadOrchestratorDO`, our API key).

## 3. Key decisions

### Claude

> Superseded by section 9 (single-token model). The bullets below are the Phase 1 history.

- Anthropic legal (https://code.claude.com/docs/en/legal-and-compliance) forbids third parties to "collect, store, or intermediate Claude.ai credentials". It allows an end user to sign in to the unmodified Claude Code binary with their own subscription in hosted sandboxes (Commercial Terms).
- Precedents:
  - Threadlines added `setup-token` capture in https://github.com/Threadlines/threadlines/pull/108 and removed it in https://github.com/Threadlines/threadlines/pull/826; it now only runs `claude auth login` in the user's container.
  - OpenCode v2.2.3 (2026-10-30) `claude-agent` provider drives the user's own `claude` binary via the Claude Agent SDK and never reads tokens: https://github.com/anomalyco/opencode/pull/58782, https://opencode.ai/docs/claude-agent.md
- **Decision (user approved):** run `claude auth login` inside a per-user persistent home. Credentials (`~/.claude/.credentials.json`) stay in the user's workspace. Our backend never reads or stores the token.
- **Decision (Phase 1, step 4):** the home is a long-lived per-user container: the `ClaudeHome` DO (keyed `${organizationId}:${userId}`) owns it and sets `setInactivityTimeout` to the 6h maximum on every use. When the container stops (6h idle, restart, deploy), the disk and the login are gone and `/connection/status` reports `connected: false`; the user reconnects. Superseded by the next decision.
- **Decision (persistence, 2026-11-20, user approved):** the CLI home survives container restarts, inactivity timeouts, deploys and local reloads. After a successful login and after every run, `ClaudeHome` archives `/home/claude/.claude` inside the container (`tar -czf`), encrypts it with the `UserVault` envelope scheme (per-object DEK wrapped by `CRED_KEY`, AAD `{ v, orgId, userId, provider: "claude-home", credId }`) and puts it in an R2 bucket (`CLAUDE_HOMES`, Alchemy `Cloudflare.R2.Bucket("ClaudeHomes")`, key `claude-home/v1/<org>/<user>.json`). A fresh container gets it restored (`tar -xzf`) before any `claude` exec. The archive is opaque bytes: never parsed, logged or sent to Convex. Disconnect and workspace deletion delete it. One Claude operation at a time per user (one queue in `ClaudeHome`).
  - Why R2 and not container snapshots: the DO container API only exposes `snapshotContainer()` (whole container) and _restoring_ directory snapshots at `start()` (`directorySnapshots`); `@cloudflare/workers-types` 5.20261120 has no call to create a directory snapshot, local `alchemy dev` support is unverified, and snapshots are stored by Cloudflare without our KEK, so we couldn't bind them to org + user or rotate keys. R2 works the same locally (Alchemy's local R2) and deployed, and reuses the audited crypto. A home archive is ~0.75 MB gzipped (mostly `skills/`).
  - Policy: this stores the user's Claude login (encrypted, opaque) in our R2, which conflicts with the "our backend never stores the token" decision above and with Anthropic's "collect, store, or intermediate Claude.ai credentials" wording. Keeping it is a deliberate user decision, taken knowing that wording. It is not assumed to be compliant: it is a **launch blocker** until Anthropic confirms it in writing (or it is replaced by something they approve).
- Concurrency: interactive login refreshes and rotates tokens. Parallel containers sharing one login race (https://github.com/anthropics/claude-code/issues/54443). Start with one Claude run at a time per user.
- Don't call it "Claude Code" in our UI marketing ("Claude Agent" is ok). Never modify the binary. Never proxy its traffic.
- Still email Anthropic sales to confirm.

### Codex

> Parked (coming soon) since 2026-11-21, see section 9.

- ChatGPT device-code login via `codex app-server` (JSON-RPC over stdio, no PTY): `account/login/start` `{ type: "chatgptDeviceCode" }`. Don't scrape `codex login --device-auth` stdout (section 5 keeps it for reference).
- OpenAI docs label ChatGPT auth in CI as "advanced, trusted private" and recommend API keys for automation. "Sign in with ChatGPT" for hosted commercial apps is waitlisted: https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt. Gray area; the user accepted it.
- **Decision (step 3):** `auth.json` is encrypted into the per-user `UserVault` DO; the login container is thrown away.
- One `auth.json` per serialized stream. Write it back after each run.

### Others

- Gemini: Google bans third-party use of Gemini CLI OAuth. Coming soon.
- GitHub Copilot: the Copilot SDK has official SaaS OAuth. Future.
- Cursor: uses the user's API key. Future.

## 4. Architecture (Phase 1)

### New package `packages/runtime` (Alchemy v2)

- Pin exact versions (beta): `alchemy@2.0.0-beta.87`, `@alchemy.run/cloudflare@2.0.0-beta.87`, `effect@^4.1.4`, `@effect/platform-bun`.
- Docs: https://alchemy.run/cloudflare/compute/containers, https://alchemy.run/cloudflare/compute/durable-objects, https://alchemy.run/cloudflare/compute/workers, https://alchemy.run/environments/secrets, https://alchemy.run/environments/local-development, https://alchemy.run/cloudflare/accounts-and-tokens, https://alchemy.run/state-store. Alchemy v1 is legacy; don't use it.

### Container control

- Use Cloudflare's native Durable Object container API `this.ctx.container` (`start` / `exec` / `destroy`) with `scheduling_policy: "durable_object"` (public beta).
- `@cloudflare/containers` is deprecated; the `Container`/`Sandbox` classes are maintained only through 2026-12-31. See https://developers.cloudflare.com/containers/guides/migrate-to-durable-object-container-api/ and https://blog.cloudflare.com/faster-agent-sandboxes/.
- API reference: https://developers.cloudflare.com/containers/api/durable-object-container/
- `exec(cmd[], { pty: { cols, rows }, env, signal })` returns `{ stdin, stdout, exitCode, output(), kill(), resize() }`.
  - With `pty`, stdin is a pipe, stderr is combined into stdout, line endings are `\r\n`.
  - `exec` does NOT inherit the env given to `start()`. Pass env on every exec.
- Disk is ephemeral. `setInactivityTimeout` max is 6h.
- Instance types range from `lite` (1/16 vCPU, 256 MiB, 2 GB) to `standard-4` (4 vCPU, 12 GiB, 20 GB).

### `alchemy.run.ts` sketch

```ts
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as State from "alchemy/State";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

const Harness = Cloudflare.Container("Harness", {
  schedulingPolicy: "durable_object",
  context: `${import.meta.dirname}/container`,
});

export const Worker = Cloudflare.Worker("HarnessLogin", {
  main: "./src/worker.ts",
  env: {
    LOGIN: Cloudflare.DurableObject("LoginSession", { containers: [Harness] }),
    VAULT: Cloudflare.DurableObject("UserVault"),
    SERVICE_SECRET: Config.Redacted("SERVICE_SECRET"),
    CRED_KEY: Config.Redacted("CRED_KEY"),
  },
});

export default Alchemy.Stack(
  "Handoff",
  { providers: Cloudflare.providers(), state: State.localState() },
  Effect.gen(function* () {
    yield* Worker;
  })
);
```

Unverified details: the `dockerfile` option; whether `alchemy dev` needs a Cloudflare login with `localState`; whether local workerd supports `exec` + pty. The **first task** is a smoke test: `exec(["node", "--version"], { pty: true })` under `alchemy dev`. Fallback: deploy to a dev stage.

### Container image

- Own Dockerfile, `FROM node:24-slim` (linux/amd64).
- Install pinned CLIs: `@anthropic-ai/claude-code@2.1.330`, `@openai/codex@0.171.0`.
- Entrypoint `sleep infinity`. Set `DISABLE_AUTOUPDATER=1`.

### Durable Objects

- `LoginSession` (one per login attempt, or per user + harness): starts the container, drives the CLI, stores status in `ctx.storage.sql`. An alarm expires the attempt (~10-16 min) and destroys the container.
- `UserVault` (per user): encrypted Codex `auth.json` and any metadata.
- Status: the client polls every 1-2s, either via Convex (Worker calls back) or a Convex action that calls the Worker.

### Convex <-> Worker auth

- Shared-secret bearer token (`SERVICE_SECRET`), compared with `crypto.subtle.timingSafeEqual`.
- Convex passes `{ userId, organizationId }` derived server-side.
- Worker -> Convex callbacks go to an `httpAction` in `packages/backend/convex/http.ts` using the same secret.
- Convex reads the secret through typed env in `convex.config.ts` `defineApp({ env })`. Repo rule: no `process.env` in `convex/`.

### Encryption (Worker side)

- AES-256-GCM via WebCrypto.
- KEK is a Worker secret (`CRED_KEY`, 32 bytes base64), imported with `importKey` as non-extractable.
- Per-record DEK, wrapped by the KEK. Random 96-bit IV.
- AAD = canonical JSON `{ v, orgId, userId, provider, credId }`.
- Store `{ kekVersion, iv, wrappedDek, ciphertext, createdAt }`.
- Rotation: add KEK v2 and re-wrap lazily.
- Never log secrets. Redact `/sk-ant-oat\d+-[A-Za-z0-9_-]+/` and JWT-shaped strings.
- Convex stores only a fingerprint + account email/plan + `lastValidatedAt`.
- Sources: https://developers.cloudflare.com/workers/runtime-apis/web-crypto/, OWASP Cryptographic Storage and Secrets Management cheat sheets.

### Existing code to copy from (Integrations feature)

- `packages/backend/convex/integrations*.ts`:
  - `startAuthorization` action returns `{ requestId, url }`.
  - `authRequest` query is polled via `convex.watchQuery`.
  - `integrationCrypto.ts`: `encryptSecret` / `decryptSecret`, format `"v1:iv:ct"`.
  - `integrationCleanup.ts`: called from `workspaces.deleteWorkspaceData`.
- `apps/web/src/lib/integrations.ts`: `openAuthPopup` opens `about:blank` synchronously first to dodge popup blockers; `messageOf` for `ConvexError`.
- Auth helpers: `workspaces.ts` `resolveActive` / `requireActive` / `requirePermission`. Action pattern = an `internalQuery` like `integrations.viewerAccess`.
- `permissions.ts` already has `harness: ["manage"]` / capability `harness:manage`.
- Rate limits live in `ratelimits.ts`.

### Web harness UI (current state and plan)

- `apps/web/src/lib/harnesses.ts`: `export const harnessClient = mockHarnessClient` is the single swap point.
- `harness-types.ts`: `HarnessClient` has `authorize`, `waitForAuthorization`, `startCliLogin`, `waitForCli`, `connect`, `disconnect`, `getConnections`, `subscribe`, `testConnection`, `validateApiKey`, `listRepositories`, `setDefaultModel`. `AuthMethodKind` = `oauth | api-key | cli | github`. `CliLoginSession` = `{ id, code, command, expiresAt }`.
- Components in `apps/web/src/components/harnesses/`: `connect-flow.tsx`, `connect-steps.tsx` (`AuthorizeStep` opens the popup AFTER an await; fix it to open synchronously. `CliStep` shows code + countdown), `harness-sheet.tsx`, `connected-panel.tsx`, `mock-auth-window.tsx`.
- Plan: replace the mock client with a Convex-backed client. Add two new flows:
  - `claude-paste`: popup to the Anthropic URL + an input to paste the code.
  - `device-code` (Codex): show URL + code + hint "Enable device code login in your ChatGPT security settings", 15-minute countdown.

## 5. CLI driver specs (verified from source and bundles)

### Claude: `claude auth login` (same screens as `claude setup-token`; bundle 2.1.329)

- **Needs a real PTY.** Ink fails with "Raw mode is not supported" otherwise. Spawn wide: cols 500, rows 50.
- **Env:** set `TERM=xterm-256color`, `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`, `DISABLE_AUTOUPDATER=1`. UNSET `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `BROWSER`, `DISPLAY` (otherwise login is a no-op or takes the wrong path). Set `HOME` / `CLAUDE_CONFIG_DIR` to the per-user persistent home.
- **Authorize URL** (printed, wrapped in an OSC 8 hyperlink):
  `https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=...&code_challenge=...&code_challenge_method=S256&state=...`
  (`setup-token` uses scope `user:inference`; `auth login` requests broader scopes.)
- **Regexes:**
  - URL, first via OSC 8: `/\x1b\]8;[^;\x07\x1b]*;(https:\/\/claude\.com\/cai\/oauth\/authorize\?[^\x07\x1b]+)(?:\x07|\x1b\\)/`
  - URL fallback, after ANSI strip + whitespace removal: `/https:\/\/claude\.com\/cai\/oauth\/authorize\?[^\s\x1b\x07"']+/` (older builds: `claude.ai/oauth/authorize`).
  - Paste prompt: `/Paste code here( if prompted)?/i`
  - Error: `/OAuth error:\s*(.+)/`, followed by "Press Enter to retry" (retry = new URL / new PKCE).
- **Success (`auth login`):** "Login successful", then verify with `claude auth status` (JSON; exit 0 = logged in; fields `loggedIn`, `authMethod` = `"claude.ai"`, `loginExpiresAt`; email/org only present for claude.ai logins).
- `setup-token` success text is "Your OAuth token (valid for 1 year):" + token `/sk-ant-oat\d+-[A-Za-z0-9_-]{20,}/`. Used since the single-token model (section 9).
- **Paste format** must be `<code>#<state>`. The CLI rejects input without `#` ("That doesn't look like the full code..."). Validate in the UI: trim, strip control chars, require `#`.
- **Submitting:** write the code, wait ~300ms, write `\r` (or bracketed paste `\x1b[200~...\x1b[201~\r`). State and PKCE are per-process, so the paste must go back into the **same PTY**.
- The paste prompt shows immediately when there's no `DISPLAY` on Linux. The flow starts automatically.
- **Prior art:**
  - telecoder (`telecoderbot/telecoder`, `src/claude/setup-token.ts`): node-pty + `@xterm/headless`, OSC 8 extraction, 300ms before Enter.
  - vm2api (`dofastted/vm2api`, `scripts/claude-setup-token-pty.py`).
  - paperclip (`paperclipai/paperclip`, `setup-token-parse.ts`).
  - Threadlines `ProviderAuthSessions.ts` (auth login only).
  - Coder docs: in-workspace `claude auth login` + `claude auth status`: https://coder.com/docs/@main/workspaces/workspace-access/claude-code-subscription.md
- **Policy note:** a non-interactive login via `CLAUDE_CODE_OAUTH_REFRESH_TOKEN` exists, but we must not hold users' refresh tokens.

### Codex: `codex app-server` device-code login (used, CLI 0.171.0)

- Verified with `codex app-server generate-ts` and a live run. Spawn `CODEX_HOME=/home/codex codex -c cli_auth_credentials_store="file" app-server` (stdin pipe, no PTY). One JSON object per line, no `jsonrpc` field.
- Handshake: request `initialize` `{ clientInfo: { name, title, version }, capabilities: null }`, then notification `initialized`.
- `account/login/start` `{ type: "chatgptDeviceCode" }` -> `{ type, loginId, verificationUrl: "https://auth.openai.com/codex/device", userCode }`. Errors come back as JSON-RPC errors (`code: -32603`, `message`). "device code login is not enabled" maps to `device_code_disabled`.
- Completion: notification `account/login/completed` `{ loginId, success, error }`. Confirm with `account/read` `{}` -> `{ account: { type: "chatgpt", email, planType } | null, requiresOpenaiAuth }`. Cancel: `account/login/cancel` `{ loginId }`.
- The image needs `ca-certificates`: Codex (Rust) uses the system CA store and `node:24-slim` ships none ("error sending request" otherwise).

### Codex: `codex login --device-auth` (reference only; openai/codex main @1c0c806)

- **Command:** `mkdir -p $CODEX_HOME; CODEX_HOME=<dir> codex -c cli_auth_credentials_store="file" login --device-auth`
- No TTY needed, no stdin (stdin = ignore). Device login CLEARS existing auth in `CODEX_HOME` first.
- **stdout** (`println!`, ANSI always present e.g. `\x1b[94m`; strip with `/\x1b\[[0-9;]*m/g`):

  ```
  Follow these steps to sign in with ChatGPT using device code authorization:
  1. Open this link in your browser and sign in to your account
     <URL>

  2. Enter this one-time code (expires in 15 minutes)
     <CODE>

  Continue only if you started this login in Codex...
  ```
- **Regexes:**
  - URL: `/(https:\/\/\S+\/codex\/device)\b/` (= `https://auth.openai.com/codex/device`)
  - Code: `/one-time code[^\n]*\n\s*([A-Z0-9]+(?:-[A-Z0-9]+)+)/` (format is server-defined; keep it loose).
- **Endpoints** (the CLI calls these; listed for understanding): `POST https://auth.openai.com/api/accounts/deviceauth/usercode` with `{ client_id: "app_EMoamEEZ73f0CkXaXp7hrann" }`; polls `.../deviceauth/token` (403/404 = pending) at the server's `interval`; 15-minute deadline.
- **Exit codes:**
  - 0 + stderr "Successfully logged in".
  - 1 + "Error logging in: <e>" (e.g. "device auth timed out after 15 minutes").
  - 404 on usercode -> "device code login is not enabled for this Codex server..." -> tell the user: "Enable device code login in your ChatGPT security settings (personal) or workspace permissions (admin)" (beta).
- **Status:** `codex login status` (stderr): exit 0 "Logged in using ChatGPT"; exit 1 "Not logged in".
- **auth.json** (in `$CODEX_HOME`, mode 0600, written atomically):

  ```json
  {
    "auth_mode": "chatgpt",
    "OPENAI_API_KEY": null,
    "tokens": {
      "id_token": "...",
      "access_token": "...",
      "refresh_token": "...",
      "account_id": "...",
      "oauth_provenance": {},
      "login_owner_id": "..."
    },
    "last_refresh": "<RFC3339>"
  }
  ```
- **Email/plan:** decode the `id_token` payload: `email` (fallback `https://api.openai.com/profile`.email), and `https://api.openai.com/auth` -> `chatgpt_plan_type`, `chatgpt_account_id`, `chatgpt_user_id`.
- **Refresh:** proactive when the access token expires within 5 min (or `last_refresh` > 8 days); on 401, reload + refresh + retry. Refresh tokens ROTATE; reuse gives `refresh_token_reused` (also invalidated/expired) and the user must log in again.
- Official guidance: "one auth.json per runner or per serialized workflow stream"; restore -> run -> write back. See https://learn.chatgpt.com/docs/auth/ci-cd-auth and https://learn.chatgpt.com/docs/auth.
- **Never call the refresh endpoint ourselves.** Let the CLI do it.

## 6. Environment

- Dev is fully local and starts with one command from the repo root: `bun run dev` (`scripts/dev.ts`) runs the **local Convex deployment** (`convex dev`, http://127.0.0.1:3210, HTTP actions on :3211), the web app (:4000) and the Worker (`alchemy dev`, http://localhost:1337) with prefixed output; Ctrl-C stops all three. No tunnel: Convex calls the Worker at `HARNESS_WORKER_URL=http://localhost:1337` and the Worker posts callbacks to `CONVEX_SITE_URL=http://127.0.0.1:3211` (`packages/runtime/.env`). Plain http on localhost needs no special casing; only vendor URLs (`verificationUrl`, `authorizeUrl`) are required to be https. Setup from a fresh clone: README "First run".
- Verified locally (2026-11-20): `convex dev` pushes to the local deployment; the web app serves `/sign-in` against it and proxies `/api/auth/*` to :3211; `harnessCleanup.purgeRuntime` run with `bunx convex run` reaches the Worker over http (`/connection/disconnect` x2); a `harnessLoginAttempts` row created with `bunx convex run harnesses:createAttempt` moved to `awaiting-user`, then `cancelled`, only through the Worker's callbacks after direct `/login/start` and `/login/:id/cancel` calls. The user then signed up and connected Claude and Codex on the local stack.
- Host toolchain: bun, node, Docker (daemon running). Devbox is optional (`devbox.json` includes `docker-client`; the daemon must come from the host: Docker Engine, or NixOS `virtualisation.docker.enable = true`).
- Container egress: `alchemy dev` routes container traffic through the host (`172.17.0.1:<port>` on `docker0`); a host firewall must allow it (ufw: `sudo ufw allow in on docker0`, the user does this).
- Local DO-scheduled containers need a runtime equivalent to Wrangler >= 4.136. Set `DOCKER_HOST` if needed. See https://developers.cloudflare.com/containers/guides/local-dev/.
- The local Convex backend binary can panic at startup (`fastant ... tsc_now.rs: attempt to subtract with overflow`) on this machine (kernel clocksource `hpet`, TSC not trusted). It is random and startup-only; `scripts/dev.ts` restarts `convex dev` up to 3 times.
- The cloud dev deployment `canny-lark-311` is kept (its env files are backed up as gitignored `*.cloud.bak`, README "Convex deployments"); it would need a public Worker URL (deploy, or a tunnel) to use harnesses.
- Deploying needs a Cloudflare account on Workers Paid and `alchemy profile edit --add Cloudflare` (the user does the login themselves).
- Secrets: `SERVICE_SECRET`, `CRED_KEY` in `packages/runtime/.env` (never committed). Convex env via `bunx convex env set` (same `SERVICE_SECRET` on Convex).
- Testing real logins needs the user's own Claude Pro/Max and ChatGPT accounts. The user completes the vendor login pages themselves. Agents must never type passwords.

## 7. Next steps (ordered checklist)

1. [x] Linux env: host bun + node + Docker (Devbox optional), `bun install`, local stack via `bun run dev` (section 6).
2. [x] Smoke test: scaffold `packages/runtime` (Alchemy v2), Dockerfile with pinned CLIs, a DO that runs `exec(["node", "--version"], { pty: true })`. Confirm under `alchemy dev` (else deploy a dev stage).

   **Findings (2026-11-20):**
   - Built: `packages/runtime` (`@handoff/runtime`): `alchemy.run.ts`, `container/Dockerfile`, `src/worker.ts` (`LoginSession` DO + `GET /smoke`, bearer `SERVICE_SECRET`), `.env.example`. Run with `bun run dev:runtime` (needs `packages/runtime/.env`, see `.env.example`).
   - Verified locally under `alchemy dev` (workerd 1.20261026.1 + host Docker 29.9): `ctx.container.start` / `exec` with `pty: { cols: 120, rows: 30 }` / `destroy` all work. `/smoke` returned exit 0 for `node --version` (v24.22.3), `claude --version` (2.1.329), `codex --version` (0.171.0), `isPty: true`, `\r\n` line endings. Local exec is implemented with `docker exec`.
   - `alchemy dev` needs **no Cloudflare login** with `Alchemy.localState()`: every resource is created `(local)`, the account id falls back to a placeholder. State goes to `packages/runtime/.alchemy/` (gitignored).
   - The sketch was right apart from these corrections: `localState` is `Alchemy.localState()` from `"alchemy"` (no `alchemy/State` import needed); the image option is `context` (+ optional `dockerfile`, defaulting to `<context>/Dockerfile`); type the binding as `Cloudflare.DurableObject<LoginSession>("LoginSession", { containers: [Harness] })`, otherwise `Cloudflare.InferEnv` hits "type instantiation is excessively deep"; the image key is `ctx.container.images.Harness` (the Container id). `maxInstances` / `instanceType` / `env` are rejected with `schedulingPolicy: "durable_object"`; pass `instance` to `start()`.
   - Alchemy needs `@effect/platform-node` installed even under Bun (optional peer, but `alchemy dev` imports it).
   - Gotcha: locally, `start({ entrypoint })` becomes the Docker `CMD` and is appended to the image `ENTRYPOINT` (it ran `sleep infinity sleep infinity` and exited 1). So the image sets `ENTRYPOINT ["sleep", "infinity"]` and `start()` passes no `entrypoint`.
   - Still unverified: anything on real Cloudflare (deploy, image push, PTY in production, cold-start time, `lite` instance being enough). To check, the user runs `bunx alchemy profile edit --add Cloudflare` (Workers Paid account; the user does the login), then `cd packages/runtime && bunx alchemy deploy --stage dev` and `curl -H "Authorization: Bearer $SERVICE_SECRET" <worker-url>/smoke`. Clean up with `bunx alchemy destroy --stage dev`. Deployed stages should use a remote state store instead of `localState`.
3. [x] `LoginSession` DO: Codex device-auth driver end to end (easiest, no paste) -> capture `auth.json` -> encrypt into `UserVault`.
4. [x] Claude `auth login` driver with paste-code. Decide the per-user persistent home mechanism (login stays in the user's workspace; never read the token).

   **Findings (steps 3 + 4, 2026-11-20):**
   - Built (`packages/runtime/src`): the contract's HTTP API in `worker.ts` + `http.ts`; `login-session.ts` (`LoginSession`, per `attemptId`: attempt row in SQL, 30s alarm ticks + 15 min expiry, ordered Convex callbacks with retries in `callback.ts`); `codex.ts` (app-server JSON-RPC driver, `id_token` claims); `claude.ts` + `claude-home.ts` (`ClaudeHome`, per user: PTY `claude auth login --claudeai`, cols 500, paste + 300ms + `\r`, then `claude auth status`); `vault.ts` (`UserVault`: encrypted Codex `auth.json`, login lock -> `busy`); `crypto.ts` (AES-256-GCM, per-record DEK wrapped by `CRED_KEY`, AAD per section 4); `redact.ts`. `/smoke` is gone. `bun test` covers regexes, paste validation, `auth status` / `id_token` parsing, crypto round trip + AAD binding, redaction.
   - `Env` is declared by hand in `src/env.ts`: `Cloudflare.InferEnv` recurses forever once DOs call each other. `CONVEX_SITE_URL` is optional config (empty = no callbacks); set it in `.env` / the deploy env.
   - A pending `container.monitor()` keeps the DO in memory for up to 15 min, which keeps the live exec handles (app-server, PTY) usable for the whole login. If the instance restarts anyway, the alarm marks the attempt `error` ("interrupted").
   - `claude auth login` 2.1.329 is a plain prompt, not Ink: `Paste code here if prompted >`. A code without `#` re-prompts in the same process. A rejected code exits with `Couldn't log in: <reason>`, so the driver spawns a fresh login and returns `awaiting-user` with a new `authorizeUrl` + `invalid_code`. Success prints `Login successful.` and exits 0. `claude auth status` gives `email`, `orgId`, `orgName`, `subscriptionType` (= plan).
   - Verified locally under `alchemy dev`: 401 without/with a wrong bearer; 400 on bad bodies; Claude `/login/start` -> `awaiting-user` with a real `https://claude.com/cai/oauth/authorize?...` URL in ~1s (warm); idempotent restart; `busy` (409) for a second attempt; wrong owner -> 404; paste without `#` -> `invalid_code`; cancel kills the PTY (the per-user container stays by design); `/connection/status` + `/connection/disconnect` for both harnesses. Codex: app-server spawns and initializes inside the workerd container, and cancelling or failing an attempt destroys its container.
   - Codex `/login/start` -> `awaiting-user` was verified **only with plain `docker run` of the same image** (real `verificationUrl` + `userCode` from OpenAI). Under `alchemy dev` the container has no internet on this machine: workerd routes container egress through `172.17.0.1:<port>` on the host and ufw drops it (`nc` from the proxy container: blocked), so `account/login/start` times out (-> `error`/`internal`). The local egress proxy also intercepts TLS and its CA is not added to the container's bundle, which may break Codex locally even with the firewall open (unverified). Claude's token exchange is blocked the same way locally.
   - Unverified: a full successful login for either harness (needs the user's accounts), the Convex callback against a real deployment, anything on real Cloudflare (DO eviction with a pending `monitor()`, container survival across deploys; a local hot reload killed the `ClaudeHome` container).
5. [ ] Convex: harness tables (connection metadata only: org, user, harnessId, status, account email/plan, connectedAt, lastCheckedAt, health), actions that call the Worker with `SERVICE_SECRET`, `httpAction` callbacks, cleanup on workspace delete, rate limits.
6. [ ] Web: Convex-backed `harnessClient`; new Claude paste-code step and Codex device-code step; mark other harnesses coming-soon; fix popup-after-await.
7. [x] E2E test in the in-app or real browser, with the user doing the vendor login.

   **Findings (2026-11-20):**
   - Built: Worker `POST /connection/test` (a real `Reply with exactly: HANDOFF_OK` prompt through the user's own login with the unmodified CLI; `probe.ts`, `codex-probe.ts`, `ClaudeHome.test`) and `POST /connection/restart`; Claude home persistence in R2 (`home-store.ts`, see section 3); Convex `harnesses.testConnection` calls it and records health, `harnesses.refreshConnections` reconciles rows with `/connection/status` when the harnesses page opens (a lost login shows "Authorization expired" + Reconnect); workspace deletion purges members' runtime credentials; the connected panel shows the last test (passed + duration, or the error). Real E2E: `packages/runtime/e2e/harness.e2e.ts` (`bun run test:e2e:harness`, skipped unless `E2E_WORKER_URL` / `E2E_USER_ID` / `E2E_ORG_ID` are set; `E2E_RELOAD=1` also reloads the local Worker).
   - Verified against the live stack of the time (`alchemy dev` + a cloudflared tunnel + the cloud dev Convex; dev has since moved to a fully local stack without a tunnel, section 6) with the user's real Claude (Team) and ChatGPT (Free) logins, 11/11 green: 401 without the secret; `not_logged_in` for an unknown user (both harnesses); status connected (both); Claude `HANDOFF_OK` in 5.4s and 4.1s; Codex `HANDOFF_OK` in 7.7s and 6.4s (the second run uses the `auth.json` written back by the first); Claude after its container was destroyed: 4.9s; after a Worker reload (all containers removed): Claude 6.3s (home restored from R2), Codex 7.7s (UserVault DO storage survives reloads). Codex was also tested twice more after earlier reloads (5.7s, 5.4s).
   - CLI flags checked against the pinned versions: `claude -p ... --max-turns 1` (hidden flag, accepted by 2.1.329) `--model haiku --tools "" --output-format json --no-session-persistence`; `codex exec --skip-git-repo-check --ephemeral --sandbox read-only --json` with `model_reasoning_effort="low"` (0.171.0; the default model is kept since plan availability varies). Failures are mapped from the CLI output to `not_logged_in` / `rate_limited` / `timeout` (90s) / `internal`.
   - Gotchas: any change under `packages/runtime/src` (even a `touch`) makes `alchemy dev` restart workerd and remove every container, which is why the Claude home must be persisted. The local Claude home archive is ~3 KB right after login and ~1 MB once the CLI has synced its skills. A running `convex dev` silently stopped pushing once; `bunx convex dev --once` fixed it. The harnesses page now preloads connections in the route loader (it used to flash every harness as "Available" until the live query arrived).
   - Unverified: anything on real Cloudflare (R2 latency, container cold starts with a restore, DO eviction during a run); `rate_limited` mapping against a real limit; the workspace-deletion purge against a real workspace delete.
8. [ ] Later phases: run sessions in containers, R2 snapshots, transcript streaming, orchestrator.

## 8. Open risks

- Policy gray areas: Anthropic's storage wording; OpenAI's hosted ChatGPT login is waitlisted. Email both vendors before launch.
- Alchemy v2 beta, DO container scheduling beta, and the Sandbox/Container class churn. Pin every version.
- Containers can restart without notice; disk is ephemeral.
- Plan limits are shared with the user's own usage of Claude/ChatGPT.

## 9. Single-token model (2026-11-21, user approved)

> **Superseded (2026-11-25).** Tokens are no longer per user: each harness has **one connection per workspace** (identity `${orgId}:workspace`, Convex row `userId: "workspace"`), connected by a member with `harness:manage` and used by every worker run. Claude connects with a pasted `claude setup-token` token or the in-app `claude auth login --claudeai` sign-in; Anthropic API keys are refused (subscriptions only). Source of truth: the headers of `packages/backend/convex/runAs.ts` and `harnesses.ts`. The pinned CLI versions are the ones in `packages/runtime/container/Dockerfile`.

### What

Every task runs in its own container. The user connects each harness **once** with **one static token**; it is stored encrypted per user in `UserVault` (same KEK/DEK AES-256-GCM envelope, AAD `{ v, orgId, userId, provider: <harnessId>, credId }`) and injected as an env var into each task container. Nothing refreshes, so parallel containers are safe. Interfaces: "Interfaces" below.

| Harness                                        | Token                                                                                                                                              | Env var                   | How the user gets it                                                                                                                                                                                                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude (`claude-code`, UI name "Claude Agent") | `claude setup-token` output: 1 year, scope `user:inference`                                                                                        | `CLAUDE_CODE_OAUTH_TOKEN` | In-app "Sign in with Claude" (the Worker runs `claude setup-token` in a throwaway container, same paste-code screens as section 5, captures the token from the PTY, encrypts it at once, destroys the container), or "Paste a token" (user runs `claude setup-token` on their own machine) |
| GitHub Copilot CLI (`github-copilot`)          | Fine-grained PAT of the user's own account with the account permission "Copilot Requests" (classic `ghp_` tokens are not supported by Copilot CLI) | `COPILOT_GITHUB_TOKEN`    | https://github.com/settings/personal-access-tokens/new (our link pre-fills name, 1-year expiry and `copilot_requests=write`)                                                                                                                                                               |
| Cursor CLI (`cursor`)                          | Cursor user API key                                                                                                                                | `CURSOR_API_KEY`          | https://cursor.com/dashboard/api                                                                                                                                                                                                                                                           |

Connecting (paste) sends one real prompt (`Reply with exactly: HANDOFF_OK`) with the token in a fresh container and stores the token only if it passes (or is only rate limited). "Test connection" does the same with the stored token. Pinned CLIs in `packages/runtime/container/Dockerfile`: Claude Code 2.1.330, `@github/copilot` 1.0.114, Cursor CLI `2026.11.19-f005e9d` (the package `cursor.com/install` downloads, checked against its SHA-256), Codex 0.171.0 (parked).

### Why

`docs/auth-experiments.md`: a Claude interactive login copied into parallel containers breaks as soon as one copy refreshes (the old access token dies at once and the other copies' refresh tokens are rejected, L6/S4). Serializing Claude runs per user (the old `ClaudeHome` container) avoids that but rules out parallel tasks. `claude setup-token` tokens don't refresh at all, and Copilot PATs and Cursor API keys are static by design, so "one token, many containers" has no race. It also removes the per-user long-lived container and the R2 home persistence: `ClaudeHome` and `home-store.ts` are deleted; the `CLAUDE_HOMES` bucket binding stays only so old archives can be deleted (`legacy-home.ts`; Claude disconnect, a new Claude token, and the one-off `harnessCleanup.switchToTokens`). Remove the binding once every deployment ran the switch.

### Policy note (deliberate decision, confirm with Anthropic)

Anthropic's terms say third parties may not "collect, store, or intermediate" Claude.ai credentials. A `setup-token` token is such a credential and we store it (encrypted) and inject it into containers we run. The user knows this wording and accepts it as a **deliberate decision**; it is not assumed to be compliant. It stays a **launch blocker until Anthropic confirms in writing** (email Anthropic before launch; also ask whether in-app `setup-token` capture is acceptable or only user-pasted tokens). Precedent going the other way: Threadlines removed `setup-token` capture (section 3). Mitigations: inference-only scope, encrypted at rest with a per-record key, never logged (redaction + exact-token scrubbing), never sent to Convex or the browser after it is pasted, deleted on disconnect and workspace deletion. Don't call it "Claude Code" in marketing-style UI copy ("Claude Agent").

GitHub and Cursor document env-var tokens for CI and headless use (https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli, https://cursor.com/docs/cli/reference/authentication); usage counts against the user's own plan.

### Codex: parked

Codex is `availability: "coming-soon"` in the catalog, its connect flow is hidden, no public Convex function accepts `codex`, and the Worker answers `400 parked` except for status/disconnect. The user's existing Codex connection was disconnected by `harnessCleanup.switchToTokens` (encrypted `auth.json` deleted from `UserVault`, Convex row deleted). The runtime code (`codex.ts`, `codex-probe.ts`, the `LoginSession` device-code driver) stays in the repo, unreachable. Why parked rather than switched: Codex has no static subscription token; ChatGPT logins refresh. The experiments show per-task copies of `auth.json` do work for Codex (10-day access tokens, a grace window on rotated refresh tokens, no family revocation; C1-C13), so it can come back with "newest-copy handout + compare-and-swap write-back" (`auth-experiments.md`, rules 1-4). To revisit.

### Interfaces

The interface between `packages/runtime` (Worker), `packages/backend` (Convex) and `apps/web`. Change it here and in `packages/runtime/src/types.ts` / `packages/backend/convex/harnessProtocol.ts` together. Harness ids match `apps/web/src/lib/harness-catalog.ts`: live `claude-code`, `github-copilot`, `cursor`; parked `codex` (stored rows may carry it, no public Convex function accepts it).

**Token shape checks** (Convex and Worker, after removing whitespace and control characters, max 512 chars; errors never echo the token): Claude `^sk-ant-oat\d+-[A-Za-z0-9_-]{20,}$`; Copilot `^github_pat_[A-Za-z0-9_]{20,}$` (`ghp_` gets its own message); Cursor `^[A-Za-z0-9_-]{20,}$`, not another vendor's prefix.

**Worker HTTP API.** Every request: `Authorization: Bearer <SERVICE_SECRET>` (timing-safe), JSON body with `{ userId, organizationId }` derived by Convex. Errors: `{ error: { code, message } }` with a 4xx/5xx status.

| Method | Path                       | Body (besides `userId, organizationId`) | Response                                       |
| ------ | -------------------------- | --------------------------------------- | ---------------------------------------------- |
| POST   | `/login/start`             | `{ harnessId, attemptId }`              | `Attempt` (Claude only)                        |
| GET    | `/login/:attemptId`        | (none)                                  | `Attempt`                                      |
| POST   | `/login/:attemptId/code`   | `{ code }`                              | `Attempt`                                      |
| POST   | `/login/:attemptId/cancel` | (none)                                  | `Attempt`                                      |
| POST   | `/connection/token`        | `{ harnessId, token }`                  | `{ connected, account?, test }`                |
| POST   | `/connection/status`       | `{ harnessId }`                         | `{ connected, account? }` (no container)       |
| POST   | `/connection/test`         | `{ harnessId }`                         | `{ ok, reply?, durationMs, account?, error? }` |
| POST   | `/connection/disconnect`   | `{ harnessId }`                         | `{ ok: true }`                                 |

`account` is `{ email?, label?, plan? }`. `attemptId` is the Convex `harnessLoginAttempts` id; DOs: `LoginSession` by `attemptId`, `UserVault` by `${organizationId}:${userId}`, `TaskRunner` by `run:<harnessId>:<uuid>`. `/connection/token` stores the token only when its test prompt passes or is `rate_limited`; otherwise it answers 200 `connected: false` and keeps any existing token. Codex answers `400 parked` except for status and disconnect.

**Attempt statuses** (in-app Claude sign-in): `starting | awaiting-user | verifying | connected | error | expired | cancelled` (the last four are terminal; `awaiting-user` carries an https `authorizeUrl`; attempts expire after 15 minutes; one open sign-in per user).

**Error codes** for the UI: `invalid_token`, `forbidden`, `rate_limited`, `timeout`, `invalid_code`, `busy`, `parked`, `internal`, and `not_logged_in` from `/connection/test`.

**Callback.** On every attempt status change the Worker POSTs `{ userId, organizationId, ...Attempt }` to Convex `POST /harness/callback` (`harnessCallback.ts`) with the same bearer secret. Attempts never carry the token.

**Base URLs.** Convex env `HARNESS_WORKER_URL` (local `http://localhost:1337`, `alchemy dev`); Worker env `CONVEX_SITE_URL` (local `http://127.0.0.1:3211`, deployed `https://<deployment>.convex.site`).

**Convex** (`harnesses.ts`, metadata only): `connections`, `connectWithToken`, `startLogin`, `loginAttempt`, `submitClaudeCode`, `cancelLogin`, `disconnect`, `testConnection`, `refreshConnections`; every function acts on the viewer's own harnesses in the active workspace.

The owner's deployment is subscription-only (decision 2026-11-23): no workspace key is added, and the feature below stays dormant.

**Workspace key** (superseded 2026-11-25: Anthropic API keys are refused and the workspace's one subscription connection per harness runs every session, see `packages/backend/convex/runAs.ts`; the paragraph below is the old design) (`docs/plans/team-launch.md` 1.3; Claude Code only for launch). One shared credential per harness per workspace, held under the reserved identity `userId: "workspace"` (vault `${organizationId}:workspace`, Convex row `harnessConnections` with `userId: "workspace"`, `scope: "workspace"`, `preferred`, `addedByUserId`). It is an Anthropic Console API key, billed to the company: shape `^sk-ant-api\d+-[A-Za-z0-9_-]{20,}$`. Both Convex (`harnessProtocol.sanitizeWorkspaceKey`) and the Worker (`tokens.normalizeToken(…, { workspace: true })` for the `workspace` identity) refuse subscription tokens (`sk-ant-oat…`/`sk-ant-ort…`) and every other harness for that slot; members' own Claude connections still take subscription tokens only. The Worker API is unchanged (`/connection/token`, `/connection/test`, `/connection/disconnect` with `userId: "workspace"`). The vault stores the key as a Claude credential of kind `api-key`; turns and probes inject it as `ANTHROPIC_API_KEY` with `CLAUDE_CODE_OAUTH_TOKEN` and every other `CONFLICTING_ENV` variable unset (`tokens.tokenEnvFor`); subscription credentials keep `CLAUDE_CODE_OAUTH_TOKEN`. Remote Control is refused for sessions that run on the key. Convex: `workspaceKeys` (query, any member), `connectWorkspaceKey`, `testWorkspaceKey`, `removeWorkspaceKey` (actions) and `setWorkspaceKeyPreferred` (mutation), all four writes `harness:manage` only and audit-logged (`harnesses_workspace_key`). Which connection a session runs on is decided in `runAs.ts` (requester's own, else the key, else blocked; `preferred` = key first).

### Verified locally (2026-11-21)

- Worker: shape checks reject malformed tokens with 400 `invalid_token` before any container; well-shaped fake tokens are rejected by the vendors through the real CLIs (`invalid_token`: Claude "401 OAuth access token is invalid", GitHub "Bad credentials" from `/user`, Cursor "The provided API key is invalid") and nothing is stored; codex answers `parked`; `claude setup-token` in-app: authorize URL in ~1 s, a wrong code gives `invalid_code` with a new URL; cancel destroys the container.
- Convex `harnessCleanup.switchToTokens` removed the old Claude and Codex rows (2/2) and their runtime credentials; the R2 bucket holds no Claude home any more.
- The user connected all three in the web app (Claude via the in-app sign-in, Copilot with a fine-grained PAT, Cursor with a user API key): Convex rows `connected`/`ok`, a token in `UserVault` for each (Copilot `account.label` = the GitHub login; Cursor's `status --format json` exposed no email, so no account label there).
- Full E2E against those tokens (`bun run test:e2e:harness`), **26/26 green on the first run**, every run in its own fresh container:

  | Harness        | Run 1               | Run 2               | 5 parallel runs               | After the parallel runs | Fake token                                          |
  | -------------- | ------------------- | ------------------- | ----------------------------- | ----------------------- | --------------------------------------------------- |
  | Claude         | `HANDOFF_OK` 4.4 s  | `HANDOFF_OK` 4.2 s  | 5/5 `HANDOFF_OK`, 4.7-5.1 s   | `HANDOFF_OK` 4.2 s      | `invalid_token` (401 OAuth access token is invalid) |
  | GitHub Copilot | `HANDOFF_OK` 9.8 s  | `HANDOFF_OK` 8.9 s  | 5/5 `HANDOFF_OK`, 11.0-11.4 s | `HANDOFF_OK` 9.2 s      | `invalid_token` (GitHub: Bad credentials)           |
  | Cursor         | `HANDOFF_OK` 11.4 s | `HANDOFF_OK` 10.4 s | 5/5 `HANDOFF_OK`, 10.8-11.7 s | `HANDOFF_OK` 9.9 s      | `invalid_token` (provided API key is invalid)       |

  Also green: 401 without the service secret, `codex` -> 400 `parked`, unknown user -> `not_logged_in` (x3), malformed tokens -> 400 `invalid_token` without echoing them (x3), fake tokens not stored (x3), status connected (x3). Parallel safety holds: the same static token served 5 containers at once and kept working afterwards (no refresh, nothing rewritten).
- Still unverified: anything on real Cloudflare (container cold starts, many parallel containers per account), a real `forbidden` (no Copilot seat / no Claude subscription) and `rate_limited` mapping.
