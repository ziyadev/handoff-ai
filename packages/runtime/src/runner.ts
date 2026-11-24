/**
 * `TaskRunner` Durable Object: one instance (and so one container) per task.
 * Two kinds, never mixed on one instance:
 *
 * - connection tests (`probe`), addressed by a random name (`runnerName`):
 *   the user's token is passed in for this run only, injected as an env
 *   var on the exec, and the container is destroyed afterwards;
 * - harness run sessions (`runStart` / `runMessage` / `runStop`), addressed
 *   by `session:<sessionId>` (`session.ts`): the container lives across
 *   turns until stop or suspend (asked for, or after 30 min idle).
 *
 * Tokens don't refresh, so any number of runners can use the same token in
 * parallel.
 */
import { DurableObject } from "cloudflare:workers";
import { ensureStarted, getContainer } from "./container.ts";
import type { Env } from "./env.ts";
import type { ProbeOutcome } from "./probe.ts";
import { logWarning } from "./redact.ts";
import type {
  RemoteControlStartInput,
  RemoteControlStopInput,
} from "./remote-control-spec.ts";
import type {
  RunMessageInput,
  RunResumeInput,
  RunStartInput,
  RunStatusInput,
  RunStatusReply,
  RunStopInput,
  RunSuspendInput,
} from "./run-spec.ts";
import type { RunQueued, RunStarted } from "./session.ts";
import { RunSession } from "./session.ts";
import { readCliAccount, runTokenProbe } from "./token-probe.ts";
import type { Account, Result, TokenHarnessId } from "./types.ts";
import { errorMessage } from "./types.ts";

export interface ProbeRun {
  account?: Account;
  outcome: ProbeOutcome | "timeout";
}

/** A fresh runner (container) for one run. */
export const runnerName = (harnessId: TokenHarnessId): string =>
  `run:${harnessId}:${crypto.randomUUID()}`;

export class TaskRunner extends DurableObject<Env> {
  private readonly session: RunSession;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.session = new RunSession(ctx, env);
  }

  /** `POST /run/start`: queues the first turn and returns at once. */
  runStart(input: RunStartInput): Promise<Result<RunStarted>> {
    return this.session.start(input);
  }

  /** `POST /run/message`: queues a follow-up turn. */
  runMessage(input: RunMessageInput): Promise<Result<RunQueued>> {
    return this.session.message(input);
  }

  /** `POST /run/stop`: kills the running turn and ends the session. */
  runStop(input: RunStopInput): Promise<Result<{ stopped: boolean }>> {
    return this.session.stop(input);
  }

  /** `POST /run/status`: the session's state and callback outbox. */
  runStatus(input: RunStatusInput): Promise<Result<RunStatusReply>> {
    return this.session.status(input);
  }

  /** `POST /run/suspend`: returns at once; snapshots and frees the container in the background. */
  runSuspend(input: RunSuspendInput): Promise<Result<{ suspended: boolean }>> {
    return this.session.suspend(input);
  }

  /** `POST /run/resume`: restores a suspended session's container. */
  runResume(input: RunResumeInput): Promise<Result<{ resumed: boolean }>> {
    return this.session.resume(input);
  }

  /** `POST /run/remote-control/start`: answers at once, URL via callback. */
  runRemoteControlStart(
    input: RemoteControlStartInput
  ): Promise<Result<{ starting: boolean }>> {
    return this.session.startRemoteControl(input);
  }

  /** `POST /run/remote-control/stop`: `/exit`, then kill after a grace period. */
  runRemoteControlStop(
    input: RemoteControlStopInput
  ): Promise<Result<{ stopping: boolean }>> {
    return this.session.stopRemoteControl(input);
  }

  /** Only run sessions set alarms (watchdog + idle teardown). */
  override alarm(): Promise<void> {
    return this.session.alarm();
  }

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
