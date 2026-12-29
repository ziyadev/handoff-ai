# Handoff Desktop: fully local design

Handoff ships as a desktop app (Tauri v2) that runs everything on the user's
computer. No Cloudflare, no Fly, no OpenRouter key, no cloud buckets. The
Cloudflare path (`packages/runtime/alchemy.run.ts`) still exists for a future
cloud mode, but the desktop app never uses it.

## Processes

```
Tauri shell (apps/desktop/src-tauri, Rust)
 └─ spawns: bun (bundled sidecar) host.js          apps/desktop/host
      ├─ convex-local-backend (bundled binary)     :13210 cloud, :13211 site
      │    data: <dataDir>/convex                  realtime stays: same Convex
      ├─ pushes the prebuilt Convex functions      <resources>/convex-push.json
      ├─ local runtime (in-process)                :14337  packages/runtime/src/local
      │    ├─ harness runs on the host (git, claude, codex, copilot, cursor-agent)
      │    │    sandboxes: <dataDir>/sandboxes/<durable-object-name>/
      │    └─ /llm/*  LLM gateway (pi-ai): Claude / ChatGPT (Codex) / Copilot
      │         subscriptions over OAuth, or API keys; OpenAI-compatible API
      └─ web server (TanStack Start, Nitro bun output) :14000
```

The Tauri window loads `http://127.0.0.1:14000` once the host prints
`HANDOFF_READY <url>` on stdout.

## Fixed ports (desktop)

| What                     | Port  |
| ------------------------ | ----- |
| Convex cloud (sync, API) | 13210 |
| Convex site (HTTP, /mcp) | 13211 |
| Web app                  | 14000 |
| Local runtime + /llm     | 14337 |
| Phone gateway (HTTPS)    | 14443 |

All bound to `127.0.0.1` only, except the phone gateway (below).

## Handoff on your phone

`host/src/phone-gateway.ts` serves the same web app to paired phones over
the local network: HTTPS on every interface at 14443 (`HANDOFF_PHONE_PORT`),
with a self-signed certificate made once in `<dataDir>/phone/`
(`phone-cert.ts`, ECDSA P-256 encoded with node:crypto). It listens only
while a phone is paired or a pairing code is live, and refuses every request
without a paired device's cookie (`/pair` with a live code aside).

- Settings > Phone (`routes/_app/settings/phone.tsx`) makes a one-time code
  (`phone.startPairing`, 10 minutes, only its SHA-256 is stored) shown as a
  QR code of `https://<address>:14443/pair?t=<code>`. Addresses: the
  computer's IPv4 LAN addresses, then Tailscale's 100.64/10 ones
  (`HANDOFF_PHONE_ADDRESS` overrides, for tests).
- `/pair` redeems the code once (`phone.redeemPairing`, admin key), sets an
  HttpOnly Secure `handoff-device` cookie (random; Convex keeps its hash in
  `phoneDevices`) and signs the phone in to this computer's account through
  `/api/desktop/sign-in`, keeping the desktop key on the host.
- Every request is checked (`phone.checkDevice`, cached 2 s); `/api/*` except
  `/api/auth` and `/api/desktop` goes to Convex (:13210, WebSocket sync
  included), the rest to the web app (:14000). The web app served over https
  points its Convex client at its own origin (`lib/convex.ts`) and shows the
  phone's bottom tabs: Chat, Approvals (with the pending count) and Apps.
- Remove in Settings deletes the device: its next request gets 403 and its
  open sockets are closed within 3 s.
- No Web Push: browsers need a trusted certificate and a push service for
  it. Approvals show as a live count on the tab while Handoff is open.
- Away from home: Tailscale (or any VPN) on both devices; the gateway's
  tailnet address is offered when pairing. Nothing is exposed to the internet.

E2E: `apps/desktop/e2e/phone.ts`.

## Contracts

### Local runtime (`packages/runtime/src/local/index.ts`)

```ts
startRuntime(opts: {
  port: number;
  hostname?: string;            // default 127.0.0.1
  dataDir: string;              // sandboxes, sqlite state, blobs, llm credentials
  serviceSecret: string;        // bearer for Convex -> runtime calls
  credKey: string;              // vault encryption key (same as the Worker's CRED_KEY)
  convexSiteUrl: string;        // http://127.0.0.1:13211
}): Promise<{ url: string; stop(): Promise<void> }>
```

It serves the same HTTP API as the Cloudflare Worker (`src/worker.ts`), so
Convex only needs `HARNESS_WORKER_URL=http://127.0.0.1:14337`. Durable Objects,
their SQLite/KV storage and alarms, containers and R2 are replaced by local
shims (`src/local/platform/*`). A "container" is a directory on the host;
container paths (`/home/agent`, `/home/claude`, `/home/codex`, `/tmp/handoff-*`)
are mapped into that directory.

### LLM gateway (`packages/runtime/src/local/llm-gateway.ts`)

Mounted by `startRuntime` under `/llm/`. Every route needs
`Authorization: Bearer <serviceSecret>`.

- `POST /llm/v1/chat/completions`: OpenAI chat-completions compatible
  (streaming and not, tools). `model` is `<provider>/<model>` (pi-ai ids,
  e.g. `anthropic/claude-sonnet-5-6`, `openai-codex/gpt-6.2-sol`).
- `GET /llm/v1/models`: models of the providers that are signed in.
- `GET /llm/auth/status`, `POST /llm/auth/login`, `GET|POST /llm/auth/login/:id[/code]`,
  `POST /llm/auth/logout`: subscription sign-in (pi-ai OAuth) and API keys.

Credentials live in `<dataDir>/llm/auth.json` (0600).

Convex uses it when `LLM_GATEWAY_URL` (`http://127.0.0.1:14337/llm/v1`) is set;
`OPENROUTER_API_KEY` stays as the fallback for server deployments.

### Presented files (`packages/runtime/src/local/files.ts`)

Agents and orchestrators present what they made by linking it in a normal
reply (`[clip](file:///abs/clip.mp4)`, `[plan](/abs/plan.md)` or a bare
absolute path; the agent and orchestrator prompts say so). The runtime finds
those paths (`src/presented-files.ts`), stats them and reports the ones that
exist with the turn result (`result.attachments`); an orchestrator message is
resolved after it is stored (`POST /files/resolve`, `presentedFiles.ts`). The
stored message (`threadActivities` message / update / report, the session's
final `message` item) carries `attachments: { path, name, kind, size, mime }[]`.

A sandbox (a clone or scratch folder) is wiped when its session ends, so a file
presented from one is copied first to `<dataDir>/presented/<threadId>/<hash>/`
and the attachment points at the copy (`source`: the path the reply named,
which the inline chips match). Past 200 MB (a folder in all) it stays where it
is, marked `ephemeral`. Files in registered folders are never copied.

- `GET /files?path=<abs>&token=<token>`: the bytes, with `Content-Type`,
  `Range` (206) and HEAD. `GET /files/list?path=&token=`:
  `{ ok, path, entries: [{ name, path, kind, size, mime, sig }] }`. The web
  app adds `token` = base64url(HMAC-SHA256(SERVICE_SECRET, `handoff-files`))
  from the `presentedFiles.token` query (workspace members, one cached query),
  good for any allowed path. Alternatively a per-path `sig` =
  base64url(HMAC-SHA256(SERVICE_SECRET, `handoff-file:<path>`)) from
  `presentedFiles.urls`, which signs only paths a thread of the caller's
  workspace presented (or inside a presented folder; `presentedPaths` table);
  the `SERVICE_SECRET` bearer works too. CORS answers the
  loopback origins and exposes `Content-Range` / `Accept-Ranges`.
- Only paths inside `<dataDir>/sandboxes` (agent workspaces and scratch
  folders), `<dataDir>/presented` and the registered folders are served, after realpath (no symlink
  escapes), never credential folders. The roots are kept in
  `<dataDir>/file-roots.json`, which the shell's `open_path` /
  `reveal_path` commands (src-tauri/src/files.rs, `{ path }`; the web calls
  them from apps/web/src/lib/local-files.ts) check too.

## Convex env set by the host on every launch

`SITE_URL`, `BETTER_AUTH_SECRET`, `INTEGRATIONS_ENC_KEY`, `SERVICE_SECRET`,
`HARNESS_WORKER_URL`, `LLM_GATEWAY_URL`, `HANDOFF_MCP_INTERNAL_URL`
(`http://127.0.0.1:13211`, workers run on the host), `HANDOFF_DESKTOP=1`.
Secrets are generated once into `<dataDir>/secrets.json` (0600).

## GitHub

Repositories keep using a GitHub App (created from the app with GitHub's
manifest flow, the same as `scripts/setup-github-app.ts`). GitHub can't reach a
local webhook, so PR reviews and CI arrive by polling (already implemented).

## Install

CI (`.github/workflows/desktop-release.yml`) builds installers with
`tauri-action`: `.dmg` (macOS arm64 + x64), `.msi`/`.exe` (Windows),
`.AppImage`/`.deb` (Linux). Double-click, next, done. Harness CLIs that are
missing are installed on first use into `<dataDir>/tools` with the bundled bun.
