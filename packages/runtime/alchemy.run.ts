import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type { LoginSession } from "./src/worker.ts";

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
    LOGIN: Cloudflare.DurableObject<LoginSession>("LoginSession", {
      containers: [Harness],
    }),
    SERVICE_SECRET: Config.Redacted("SERVICE_SECRET"),
    CRED_KEY: Config.Redacted("CRED_KEY"),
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
