import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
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
    REPO_SNAPSHOTS: Cloudflare.R2.Bucket("RepoSnapshots"),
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
