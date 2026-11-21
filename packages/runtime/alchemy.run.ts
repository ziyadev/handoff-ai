import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import {
  SESSION_SNAPSHOT_DAYS,
  SESSION_TRANSCRIPT_DAYS,
} from "../backend/convex/retention.ts";
import type {
  LoginSession,
  RepoPrep,
  TaskRunner,
  UserVault,
} from "./src/worker.ts";

/**
 * The harness image (pinned Claude Code, GitHub Copilot, Cursor and Codex
 * CLIs). With the
 * `durable_object` scheduling policy the Durable Object picks the image and
 * instance size at runtime through `ctx.container.start()`; the image is
 * exposed to the class as `ctx.container.images.Harness`.
 */
const DAY_S = 24 * 60 * 60;
/**
 * Suspended sessions older than this resume from a fresh clone instead.
 * From the backend's retention.ts, which the web app shows as expiry.
 */
const SESSION_SNAPSHOT_MAX_AGE_S = SESSION_SNAPSHOT_DAYS * DAY_S;
/**
 * Worker CLI transcripts (`session-transcripts/v1/...`), rewritten after
 * every turn: kept this long after the last write (the conversation a
 * restarted session reattaches to). From retention.ts too.
 */
const SESSION_TRANSCRIPT_MAX_AGE_S = SESSION_TRANSCRIPT_DAYS * DAY_S;

export const Harness = Cloudflare.Container("Harness", {
  schedulingPolicy: "durable_object",
  context: `${import.meta.dirname}/container`,
});

export const Worker = Cloudflare.Worker("HarnessLogin", {
  main: `${import.meta.dirname}/src/worker.ts`,
  env: {
    // One per login attempt; runs the throwaway `claude setup-token` container.
    LOGIN: Cloudflare.DurableObject<LoginSession>("LoginSession", {
      containers: [Harness],
    }),
    // One per task run (random name): a fresh container with the user's token.
    RUNNER: Cloudflare.DurableObject<TaskRunner>("TaskRunner", {
      containers: [Harness],
    }),
    // One per repository: clones, installs and snapshots it into R2.
    REPO_PREP: Cloudflare.DurableObject<RepoPrep>("RepoPrep", {
      containers: [Harness],
    }),
    // Repository sandbox snapshots (zstd tars of /home/agent), newest only.
    // Also run sessions' workspaces (`session-snapshots/v1/...`, 30 days)
    // and their CLI transcripts (`session-transcripts/v1/...`, 180 days).
    REPO_SNAPSHOTS: Cloudflare.R2.Bucket("RepoSnapshots", {
      lifecycleRules: [
        {
          id: "expire-session-snapshots",
          prefix: "session-snapshots/",
          deleteObjectsTransition: {
            condition: { type: "Age", maxAge: SESSION_SNAPSHOT_MAX_AGE_S },
          },
          abortMultipartUploadsTransition: {
            condition: { type: "Age", maxAge: DAY_S },
          },
        },
        {
          id: "expire-session-transcripts",
          prefix: "session-transcripts/",
          deleteObjectsTransition: {
            condition: { type: "Age", maxAge: SESSION_TRANSCRIPT_MAX_AGE_S },
          },
          abortMultipartUploadsTransition: {
            condition: { type: "Age", maxAge: DAY_S },
          },
        },
      ],
    }),
    // One per org + user: the encrypted harness tokens + login locks.
    VAULT: Cloudflare.DurableObject<UserVault>("UserVault"),
    // Legacy per-user Claude home archives (pre single-token model). Only
    // deleted now; drop the binding once every deployment ran the switch.
    CLAUDE_HOMES: Cloudflare.R2.Bucket("ClaudeHomes"),
    SERVICE_SECRET: Config.Redacted("SERVICE_SECRET"),
    CRED_KEY: Config.Redacted("CRED_KEY"),
    // Convex HTTP actions origin (https://<deployment>.convex.site). Empty
    // disables the status callback (local runs without Convex).
    CONVEX_SITE_URL: Config.String("CONVEX_SITE_URL").pipe(
      Config.withDefault("")
    ),
  },
});

export default Alchemy.Stack(
  "Handoff",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const worker = yield* Worker;
    return { url: worker.url };
  })
);
