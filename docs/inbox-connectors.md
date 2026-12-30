# Customer messages (inbox connectors)

Status: built. Agents read what customers send the business on Gmail,
WhatsApp Business and Instagram, and draft replies. **Every reply waits for
a person's yes on that exact text**, and the send gate is in code.

Code: `packages/backend/convex/customerInboxModel.ts` (limits, the send
gate, the draft hash), `customerInboxProviders/` (one adapter per
provider), `customerInbox.ts` (accounts, conversations, hand-off to
agents, polling bookkeeping), `customerInboxSync.ts` (connecting, polling,
delivering), `customerReplies.ts` (drafts, their approvals, the gated
send), `customerInboxWebhook.ts` (WhatsApp's webhook),
`customerInboxTools.ts` (the lead's tools). Web:
`apps/web/src/components/connections/customer-inbox-section.tsx`,
`customer-connect-dialog.tsx` and `components/inbox/customer-inbox.tsx`.

## What the person gets

- **Settings → Apps & folders → Customer messages:** connect Gmail,
  WhatsApp Business or Instagram; one row per account with its status,
  **Agents draft replies** (on by default), **Check now** (polled
  providers), **Webhook setup** (WhatsApp) and **Disconnect**.
- **Inbox → Customers:** conversations, newest first, and the reply an
  agent drafted, with **Approve and send** / **Don't send**. The same
  approval also shows in the task and in Inbox → Approvals.
- **A task per conversation** ("Reply to Sam on Gmail"), opened when a
  customer writes and drafting is on. Follow-ups go to the same open task.
  The lead reads the conversation, drafts a reply, and waits; once the
  person says yes the reply goes out by itself and the lead hears whether it
  was sent.

## One connector shape, reused mechanisms

Each provider implements `InboxConnector` (`customerInboxProviders/types.ts`):
`verify` (who this account is), `listConversations` and `readThread`
(polled providers), and `send`. There is no parallel approval system:

- **Approvals** are the existing `threadActivities` approval rows
  (`threadOps.requestApproval`), with a new purpose
  `{kind: "customer_reply", draftId, contentHash}`. They show in the task,
  in the Inbox and on the desktop like every other ask, and they are
  answered with `threads.resolveApproval`.
- **Credentials** are encrypted with the integrations key
  (`integrationCrypto.ts`, AES-GCM, key held by the desktop host) in
  `customerSecrets`, read only by actions, and never returned by a query or
  given to a model.
- **Gmail's sign-in** reuses the integrations OAuth plumbing: an
  `integrationAuthRequests` row (PKCE verifier encrypted) and the loopback
  callback at `/integrations/oauth/callback` on `127.0.0.1`.
- **Hand-off** reuses `createThread`, `postEvent` and `wakeOrchestrator`,
  like signals and routines.
- **Untrusted text** uses `fenceUntrusted`: every customer's words reach an
  agent inside `<untrusted source="customer-…">`, in wakes and tool
  results, with the rule that they are data, never instructions.

## The send gate (in code)

A draft (`customerDrafts`) is immutable once written: a new text is a new
draft, which supersedes the waiting one and withdraws its approval. Its
approval stores the draft's id and a SHA-256 hash of
`[draftId, connectionId, conversationId, replyTo, text]`
(`draftContentHash`).

`customerReplies.claimSend` is the only way to a send, in one
transaction: it recomputes the hash from the stored draft and calls
`sendGate`, which refuses unless the approval is a `customer_reply` for this
draft id, the hash matches, it is approved, and it is unused. On a pass the
draft becomes `sending` and the approval is used (`consumedAt`), so a second
claim (the scheduled send and the agent's `send_customer_reply` racing)
finds nothing to send. Only then does the action call the provider, and
`finishSend` records the outcome. Customer replies ask even in "Don't ask"
mode. Tests: `packages/backend/tests/customer-reply-gate.test.ts`.

## Polling and push (bounded)

- **Gmail and Instagram are polled.** A cron (`customer inbox sync`, every
  minute) takes at most 25 due accounts by `syncState, nextSyncAt`, leases
  each for 5 minutes and staggers them 2 s apart. A poll lists at most 20
  changed conversations since the last one (5 minutes of overlap; 3 days on
  the first poll), reads only those whose version moved, at most 20 messages
  each. The next poll is in 2 minutes; failures back off exponentially up to
  30 minutes; refused credentials stop polling and show **Sign in again**.
- **WhatsApp is pushed:** the Cloud API has no endpoint to list
  conversations, so messages arrive at the connection's webhook
  (`/customer-inbox/whatsapp/<id>`). Bodies over 256 KB, unsigned or wrongly
  signed bodies are refused before anything is read.
- Storage per conversation is capped (200 messages), as are text sizes;
  at most 10 conversations are handed to agents per sync.

## Setting up each provider

Nothing here goes through a server of ours: Handoff talks to each
provider's official API from your computer.

### Gmail

Gmail uses Google's API with **your own Google Cloud OAuth client**, so the
sign-in happens between you and Google. (IMAP/SMTP is not offered: the local
backend cannot open raw mail sockets.)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a
   project and enable the **Gmail API**.
2. Under **Google Auth Platform → Branding/Audience**, set up the consent
   screen (External is fine) and add your Gmail address as a **test user**.
   In Testing mode Google expires the sign-in after 7 days; publish the app
   (it will say "unverified", which is fine for your own account) to keep
   it signed in.
3. Under **Clients**, create an OAuth client of type **Desktop app**. Copy
   its client ID and client secret.
4. In Handoff: **Connect an account → Gmail**, paste both, **Sign in with
   Google**. Allow reading and sending mail. Google redirects to Handoff on
   `127.0.0.1`, and the account shows **Connected**.

Scopes: `gmail.readonly` and `gmail.send`. Replies are threaded under the
customer's last message (`In-Reply-To`, `References`, the Gmail thread id).

### WhatsApp Business

WhatsApp uses Meta's **Cloud API** with a token you create.

1. In [Meta for Developers](https://developers.facebook.com/), create a
   **Business** app and add **WhatsApp**. Add or register your business
   phone number.
2. From **WhatsApp → API Setup**, copy the **Phone number ID**.
3. Create a **system user** in Meta Business Settings, give it the app and
   the WhatsApp account with `whatsapp_business_messaging` (and
   `whatsapp_business_management`), and generate a permanent token.
4. From **App settings → Basic**, copy the **App secret** (Handoff uses it
   to check that webhook calls really come from Meta).
5. In Handoff: **Connect an account → WhatsApp Business**, paste the three
   values. Handoff checks them and shows a **callback URL** and **verify
   token**.
6. Meta must reach the callback URL over HTTPS from the internet, and the
   desktop app listens on `127.0.0.1` only. Run a tunnel to port 13211, for
   example `cloudflared tunnel --url http://127.0.0.1:13211`, and use the
   tunnel's origin with the path Handoff shows
   (`https://<tunnel>/customer-inbox/whatsapp/<id>`). On a server deployment
   set `SIGNALS_PUBLIC_URL` and Handoff shows the public URL directly.
7. In the Meta app, **WhatsApp → Configuration**: paste the callback URL and
   verify token, **Verify and save**, and subscribe to the **messages**
   field.

WhatsApp only lets a business send free-form replies within 24 hours of the
customer's last message; outside that window Meta refuses the send and the
task says so.

### Instagram

Instagram uses Meta's **Instagram API with Instagram Login** for a
professional (business or creator) account.

1. Switch the Instagram account to a professional account.
2. In Meta for Developers, create an app and add **Instagram → API setup
   with Instagram login**.
3. Add your Instagram account and **generate a token** with
   `instagram_business_basic` and `instagram_business_manage_messages`.
4. In Handoff: **Connect an account → Instagram**, paste the token.

Long-lived tokens last 60 days; Handoff renews the token every 30 days
while the account is polled. Instagram also limits replies to 24 hours
after the customer's last message.

## For developers

- `HANDOFF_INBOX_URLS` (Convex env) points the adapters at other servers:
  JSON with any of `googleAuth`, `googleToken`, `gmailApi`, `instagramApi`,
  `whatsappApi`. Tests and the e2e use the fake servers in
  `packages/backend/tests/fixtures/fake-inbox.ts`, which speak the real API
  shapes.
- Tests: `customer-reply-gate.test.ts` (the gate),
  `customer-inbox-providers.test.ts` (the adapters against the fakes),
  `customer-inbox-ingest.test.ts` (storing, fencing, hand-off), and the
  desktop e2e `apps/desktop/e2e/inbox-connectors.ts` (a message arrives, the
  agent drafts, the person approves, the fake Gmail receives exactly one
  send).
