/**
 * Stand-in for the `cloudflare:workers` module when the runtime runs on the
 * user's computer (`src/local`). The Bun plugin in `../plugin.ts` resolves
 * `cloudflare:workers` here. Only `DurableObject` is used by the runtime.
 */
export class DurableObject<Env = unknown> {
  protected ctx: DurableObjectState;
  protected env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
