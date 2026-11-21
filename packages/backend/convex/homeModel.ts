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
   * The workspace's monthly budget: the sum of its active orchestrators'
   * monthly caps (orchestratorBudget.ts). Null when the client sent no
   * `month` or there are no orchestrators; the meter is hidden then.
   */
  budgetUsd: v.union(v.number(), v.null()),
  /** Month-to-date spend of every orchestrator (null with `budgetUsd`). */
  monthSpendUsd: v.union(v.number(), v.null()),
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
  monthSpendUsd: null,
  capped: false,
};
