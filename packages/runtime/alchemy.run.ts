import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type { ClaudeHome, LoginSession, UserVault } from "./src/worker.ts";

/**
 * The harness image (pinned Claude Code + Codex CLIs). With the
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
    // One per login attempt; runs the throwaway Codex login container.
    LOGIN: Cloudflare.DurableObject<LoginSession>("LoginSession", {
      containers: [Harness],
    }),
    // One per org + user: encrypted Codex auth.json + login locks.
    VAULT: Cloudflare.DurableObject<UserVault>("UserVault"),
    // One per org + user: the long-lived container holding the Claude login.
    CLAUDE_HOME: Cloudflare.DurableObject<ClaudeHome>("ClaudeHome", {
      containers: [Harness],
    }),
    // Per-user encrypted archives of the Claude CLI home (`/home/claude/.claude`),
    // so a container restart, reload or deploy doesn't log the user out.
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
