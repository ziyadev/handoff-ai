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
  // Global ceiling across all auth emails (protects the Resend quota).
  authEmailGlobal: {
    kind: "token bucket",
    rate: 100,
    period: MINUTE,
    capacity: 100,
  },
});
