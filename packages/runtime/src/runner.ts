/**
 * `TaskRunner` Durable Object: one instance (and so one fresh container) per
 * task run, addressed by a random name (`runnerName`). Today a "task" is a
 * connection test; agent runs will use the same shape. The user's token is
 * passed in for this run only, injected as an env var on the exec, and the
 * container is destroyed afterwards. Tokens don't refresh, so any number of
 * runners can use the same token in parallel.
 */
import { DurableObject } from "cloudflare:workers";
import { ensureStarted, getContainer } from "./container.ts";
import type { Env } from "./env.ts";
import type { ProbeOutcome } from "./probe.ts";
import { logWarning } from "./redact.ts";
import { readCliAccount, runTokenProbe } from "./token-probe.ts";
import type { Account, TokenHarnessId } from "./types.ts";
import { errorMessage } from "./types.ts";

export interface ProbeRun {
  account?: Account;
  outcome: ProbeOutcome | "timeout";
}

/** A fresh runner (container) for one run. */
export const runnerName = (harnessId: TokenHarnessId): string =>
  `run:${harnessId}:${crypto.randomUUID()}`;

export class TaskRunner extends DurableObject<Env> {
  /** Sends the test prompt with `token` in a fresh container, then destroys it. */
  async probe(harnessId: TokenHarnessId, token: string): Promise<ProbeRun> {
    const container = getContainer(this.ctx);
    try {
      if (container.running) {
        await container.destroy(); // Always start clean.
      }
      await ensureStarted(container);
      const outcome = await runTokenProbe(container, harnessId, token);
      const account =
        outcome === "timeout"
          ? undefined
          : await readCliAccount(container, harnessId, token).catch(
              () => undefined
            );
      return { outcome, account };
    } finally {
      await container
        .destroy()
        .catch((error: unknown) =>
          logWarning("runner teardown failed:", errorMessage(error))
        );
    }
  }
}
