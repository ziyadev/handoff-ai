# Harness auth plan (Phase 1)

Handoff doc for a fresh Claude Code session. Read top to bottom before doing anything. No secrets live in this file.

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

- Anthropic legal (https://code.claude.com/docs/en/legal-and-compliance) forbids third parties to "collect, store, or intermediate Claude.ai credentials". It allows an end user to sign in to the unmodified Claude Code binary with their own subscription in hosted sandboxes (Commercial Terms).
- Precedents:
  - Threadlines stopped capturing `setup-token` and now only runs `claude auth login` in the user's container: https://github.com/Threadlines/threadlines/pull/108
  - OpenCode v2.2.3 (2026-10-30) `claude-agent` provider drives the user's own `claude` binary via the Claude Agent SDK and never reads tokens: https://github.com/anomalyco/opencode/pull/58782, https://opencode.ai/docs/claude-agent.md
- **Decision (user approved):** run `claude auth login` inside a per-user persistent home. Credentials (`~/.claude/.credentials.json`) stay in the user's workspace. Our backend never reads or stores the token.
- Persist that home between containers (per-user snapshot, e.g. R2/DirectoryBackup or container snapshots). The exact mechanism is decided during the Phase 1 build. Until then the login container can stay alive per user.
- Concurrency: interactive login refreshes and rotates tokens. Parallel containers sharing one login race (https://github.com/anthropics/claude-code/issues/54443). Start with one Claude run at a time per user.
- Don't call it "Claude Code" in our UI marketing ("Claude Agent" is ok). Never modify the binary. Never proxy its traffic.
- Still email Anthropic sales to confirm.

### Codex

- ChatGPT login via `codex login --device-auth`.
- OpenAI docs label ChatGPT auth in CI as "advanced, trusted private" and recommend API keys for automation. "Sign in with ChatGPT" for hosted commercial apps is waitlisted: https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt. Gray area; the user accepted it.
- Store `auth.json` encrypted in a per-user Vault DO (acceptable for Codex), or keep it in the per-user home like Claude. Design choice to make during the build.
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
- Install pinned CLIs: `@anthropic-ai/claude-code@2.1.329`, `@openai/codex@0.171.0`.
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
- `setup-token` success text is "Your OAuth token (valid for 1 year):" + token `/sk-ant-oat\d+-[A-Za-z0-9_-]{20,}/`. **NOT used** (policy).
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

### Codex: `codex login --device-auth` (openai/codex main @1c0c806)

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

- Dev happens on the user's Linux (dual boot, same user) with Devbox. `devbox.json` already includes `docker-client` (Linux only; packages map form).
- The Docker daemon must come from the host (Docker Engine, or NixOS `virtualisation.docker.enable = true`).
- Local dev for DO-scheduled containers needs a runtime equivalent to Wrangler >= 4.136. Set `DOCKER_HOST` if needed. See https://developers.cloudflare.com/containers/guides/local-dev/.
- Deploying needs a Cloudflare account on Workers Paid and `alchemy profile edit --add Cloudflare` (the user does the login themselves).
- Secrets: `SERVICE_SECRET`, `CRED_KEY` in `.env` (never committed). Convex env via `npx convex env set`.
- Testing real logins needs the user's own Claude Pro/Max and ChatGPT accounts. The user completes the vendor login pages themselves. Agents must never type passwords.

## 7. Next steps (ordered checklist)

1. [ ] Linux env: install Devbox + Docker (user does this, needs sudo), `devbox shell`, `bun install`.
2. [x] Smoke test: scaffold `packages/runtime` (Alchemy v2), Dockerfile with pinned CLIs, a DO that runs `exec(["node", "--version"], { pty: true })`. Confirm under `alchemy dev` (else deploy a dev stage).

   **Findings (2026-11-20):**
   - Built: `packages/runtime` (`@handoff/runtime`): `alchemy.run.ts`, `container/Dockerfile`, `src/worker.ts` (`LoginSession` DO + `GET /smoke`, bearer `SERVICE_SECRET`), `.env.example`. Run with `bun run dev:runtime` (needs `packages/runtime/.env`, see `.env.example`).
   - Verified locally under `alchemy dev` (workerd 1.20261026.1 + host Docker 29.9): `ctx.container.start` / `exec` with `pty: { cols: 120, rows: 30 }` / `destroy` all work. `/smoke` returned exit 0 for `node --version` (v24.22.3), `claude --version` (2.1.329), `codex --version` (0.171.0), `isPty: true`, `\r\n` line endings. Local exec is implemented with `docker exec`.
   - `alchemy dev` needs **no Cloudflare login** with `Alchemy.localState()`: every resource is created `(local)`, the account id falls back to a placeholder. State goes to `packages/runtime/.alchemy/` (gitignored).
   - The sketch was right apart from these corrections: `localState` is `Alchemy.localState()` from `"alchemy"` (no `alchemy/State` import needed); the image option is `context` (+ optional `dockerfile`, defaulting to `<context>/Dockerfile`); type the binding as `Cloudflare.DurableObject<LoginSession>("LoginSession", { containers: [Harness] })`, otherwise `Cloudflare.InferEnv` hits "type instantiation is excessively deep"; the image key is `ctx.container.images.Harness` (the Container id). `maxInstances` / `instanceType` / `env` are rejected with `schedulingPolicy: "durable_object"`; pass `instance` to `start()`.
   - Alchemy needs `@effect/platform-node` installed even under Bun (optional peer, but `alchemy dev` imports it).
   - Gotcha: locally, `start({ entrypoint })` becomes the Docker `CMD` and is appended to the image `ENTRYPOINT` (it ran `sleep infinity sleep infinity` and exited 1). So the image sets `ENTRYPOINT ["sleep", "infinity"]` and `start()` passes no `entrypoint`.
   - Still unverified: anything on real Cloudflare (deploy, image push, PTY in production, cold-start time, `lite` instance being enough). To check, the user runs `bunx alchemy profile edit --add Cloudflare` (Workers Paid account; the user does the login), then `cd packages/runtime && bunx alchemy deploy --stage dev` and `curl -H "Authorization: Bearer $SERVICE_SECRET" <worker-url>/smoke`. Clean up with `bunx alchemy destroy --stage dev`. Deployed stages should use a remote state store instead of `localState`.
3. [ ] `LoginSession` DO: Codex device-auth driver end to end (easiest, no paste) -> capture `auth.json` -> encrypt into `UserVault`.
4. [ ] Claude `auth login` driver with paste-code. Decide the per-user persistent home mechanism (login stays in the user's workspace; never read the token).
5. [ ] Convex: harness tables (connection metadata only: org, user, harnessId, status, account email/plan, connectedAt, lastCheckedAt, health), actions that call the Worker with `SERVICE_SECRET`, `httpAction` callbacks, cleanup on workspace delete, rate limits.
6. [ ] Web: Convex-backed `harnessClient`; new Claude paste-code step and Codex device-code step; mark other harnesses coming-soon; fix popup-after-await.
7. [ ] E2E test in the in-app or real browser, with the user doing the vendor login.
8. [ ] Later phases: run sessions in containers, R2 snapshots, transcript streaming, orchestrator.

## 8. Open risks

- Policy gray areas: Anthropic's storage wording; OpenAI's hosted ChatGPT login is waitlisted. Email both vendors before launch.
- Alchemy v2 beta, DO container scheduling beta, and the Sandbox/Container class churn. Pin every version.
- Containers can restart without notice; disk is ephemeral.
- Plan limits are shared with the user's own usage of Claude/ChatGPT.
