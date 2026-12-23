import { HOUR, MINUTE, RateLimiter, SECOND } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";

// Per-recipient limits on auth emails. Better Auth's own limiter (see auth.ts)
// is per-IP behind the TanStack Start proxy; these are keyed by email address,
// so nobody can mail-bomb an inbox regardless of where requests come from.
export const rateLimiter = new RateLimiter(components.rateLimiter, {
  verificationEmail: {
    kind: "token bucket",
    rate: 5,
    period: HOUR,
    capacity: 3,
  },
  passwordResetEmail: {
    kind: "token bucket",
    rate: 5,
    period: HOUR,
    capacity: 3,
  },
  // Workspace invitations, per recipient (resends included).
  invitationEmail: {
    kind: "token bucket",
    rate: 10,
    period: HOUR,
    capacity: 5,
  },
  // Harness logins started, per user + workspace (each one boots a container).
  harnessLoginStart: {
    kind: "token bucket",
    rate: 10,
    period: HOUR,
    capacity: 5,
  },
  // Claude paste-code submissions, per user + workspace.
  harnessCodeSubmit: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  // Harness tokens pasted, per user + workspace (each one boots a container
  // and sends a real prompt on the user's plan).
  harnessTokenSubmit: {
    kind: "token bucket",
    rate: 20,
    period: HOUR,
    capacity: 10,
  },
  // Harness connection tests, per user + workspace (each sends a real
  // prompt on the user's own plan).
  harnessConnectionTest: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  // Team edits (orchestrators, agent roles, rules), per user + workspace.
  teamWrite: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 30,
  },
  // Avatars drawn by the model ("Generate"), per user + workspace.
  markGenerate: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 8,
  },
  // Signal events ingested, per source (docs/signals-design.md).
  signalIngest: {
    kind: "token bucket",
    rate: 600,
    period: MINUTE,
    capacity: 600,
  },
  // Signal events ingested, per workspace across its sources.
  signalIngestWorkspace: {
    kind: "token bucket",
    rate: 3000,
    period: MINUTE,
    capacity: 3000,
  },
  // Signal source changes (create, rotate, pause, remove), per user + workspace.
  signalSourceWrite: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // Test events sent from the Sources tab, per user + workspace.
  signalTest: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  // Signal triage (status changes), per user + workspace.
  signalTriage: {
    kind: "token bucket",
    rate: 600,
    period: HOUR,
    capacity: 60,
  },
  // Thread writes (create, messages, approvals, links, status), per user + workspace.
  threadWrite: {
    kind: "token bucket",
    rate: 600,
    period: HOUR,
    capacity: 60,
  },
  // Threads created, per user + workspace (each wakes the orchestrator).
  threadCreate: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // Routine changes (create, edit, pause/resume, take over, remove), per user + workspace.
  routineWrite: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // "Run now" on a routine, per routine (each run opens a thread on the owner's plan).
  routineRunNow: {
    kind: "token bucket",
    rate: 10,
    period: HOUR,
    capacity: 3,
  },
  // Session take over / hand back / driver messages / stop, per user + workspace.
  sessionDrive: {
    kind: "token bucket",
    rate: 600,
    period: HOUR,
    capacity: 60,
  },
  // API tokens created, per user + workspace (apiTokens.ts).
  apiTokenCreate: {
    kind: "token bucket",
    rate: 10,
    period: HOUR,
    capacity: 5,
  },
  // /mcp requests, per token (docs/handoff-mcp-design.md section 3).
  handoffRead: {
    kind: "token bucket",
    rate: 300,
    period: MINUTE,
    capacity: 300,
  },
  // /mcp write tool calls, per token.
  handoffWrite: {
    kind: "token bucket",
    rate: 30,
    period: MINUTE,
    capacity: 30,
  },
  // /mcp requests with a missing or unknown token, per IP prefix (no brute force).
  mcpAuthFail: {
    kind: "token bucket",
    rate: 20,
    period: MINUTE,
    capacity: 20,
  },
  // Worker post_progress, per session: one per 10 seconds.
  workerProgress: {
    kind: "token bucket",
    rate: 1,
    period: 10 * SECOND,
    capacity: 1,
  },
  // Worker ask_orchestrator, per session (each one wakes the orchestrator).
  workerQuestion: {
    kind: "token bucket",
    rate: 10,
    period: HOUR,
    capacity: 3,
  },
  // Lead turns on a thread parked in Backlog (a person's message wakes a
  // planning conversation), per thread (orchestratorWake.ts).
  parkedTurn: {
    kind: "token bucket",
    rate: 20,
    period: HOUR,
    capacity: 10,
  },
  // Profile photos and workspace logos looked up on the web, per user.
  pictureLookup: {
    kind: "token bucket",
    rate: 6,
    period: MINUTE,
    capacity: 6,
  },
  // Global ceiling across all auth emails (protects the Resend quota).
  authEmailGlobal: {
    kind: "token bucket",
    rate: 100,
    period: MINUTE,
    capacity: 100,
  },
});
