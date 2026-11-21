import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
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
  // Global ceiling across all auth emails (protects the Resend quota).
  authEmailGlobal: {
    kind: "token bucket",
    rate: 100,
    period: MINUTE,
    capacity: 100,
  },
});
