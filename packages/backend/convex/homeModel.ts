import type { Infer } from "convex/values";
import { v } from "convex/values";

// Home dashboard read models (home.ts).

/**
 * `home.pulse`: the workspace's week since `args.since`. Every count reads at
 * most `PULSE_CAP` threads; `capped` is true when a scan hit it, so the
 * numbers are lower bounds.
 */
export const pulseValidator = v.object({
  /** Threads that moved to done in the window. */
  resolved: v.number(),
  /** Threads with any activity in the window (open or closed). */
  active: v.number(),
  /** PRs whose card was posted in the window. */
  prsOpened: v.number(),
  /** Of `prsOpened`, the ones merged since. */
  prsMerged: v.number(),
  /** Mean created → done time of `resolved` threads, or null when none. */
  avgTimeToFixMs: v.union(v.number(), v.null()),
  /** Lifetime cost of the active threads (orchestrator + workers). */
  spendUsd: v.number(),
  /**
   * A workspace-wide weekly budget. None exists yet (budgets are per thread
   * and per role session), so this is always null and the meter is hidden.
   */
  budgetUsd: v.union(v.number(), v.null()),
  capped: v.boolean(),
});
export type Pulse = Infer<typeof pulseValidator>;

export const PULSE_CAP = 200;
/** PR cards read per active thread. */
export const PULSE_PRS_PER_THREAD = 20;

export const EMPTY_PULSE: Pulse = {
  resolved: 0,
  active: 0,
  prsOpened: 0,
  prsMerged: 0,
  avgTimeToFixMs: null,
  spendUsd: 0,
  budgetUsd: null,
  capped: false,
};
