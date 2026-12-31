import type { MessageDoc } from "@convex-dev/agent";
import { toModelMessage } from "@convex-dev/agent";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import type { HistoryBudget } from "./contextCompaction";
import type {
  CutMarker,
  MemoryDeps,
  StoredMessage,
  StoredSummary,
} from "./historyMemory";

// historyMemory.ts's storage in Convex: the agent thread's messages since the
// cut point (@convex-dev/agent), the summary row (contextSummaries.ts).

/** Messages read per page, newest first. */
const PAGE = 100;
/**
 * The most messages read since the cut point: a thread compacts long before
 * this (a turn is at most a few dozen messages); a thread from before
 * compaction gets its newest ones, as it did before.
 */
export const HISTORY_FETCH_MAX = 400;

const before = (doc: Pick<MessageDoc, "order" | "stepOrder">, cut: CutMarker) =>
  doc.order < cut.order ||
  (doc.order === cut.order && doc.stepOrder < cut.stepOrder);

interface MessagePage {
  continueCursor: string;
  isDone: boolean;
  page: MessageDoc[];
}

const listPage = async (
  ctx: ActionCtx,
  agentThreadId: string,
  cursor: string | null
): Promise<MessagePage> =>
  await ctx.runQuery(components.agent.messages.listMessagesByThreadId, {
    threadId: agentThreadId,
    order: "desc",
    statuses: ["success"],
    paginationOpts: { numItems: PAGE, cursor },
  });

/** The agent thread's finished messages since `cut`, oldest first. */
export const loadMessagesSince = async (
  ctx: ActionCtx,
  agentThreadId: string,
  cut: CutMarker | null
): Promise<StoredMessage[]> => {
  const newestFirst: StoredMessage[] = [];
  let cursor: string | null = null;
  while (newestFirst.length < HISTORY_FETCH_MAX) {
    // biome-ignore lint/performance/noAwaitInLoops: pages are sequential.
    const page: MessagePage = await listPage(ctx, agentThreadId, cursor);
    let reachedCut = false;
    for (const doc of page.page) {
      if (cut && before(doc, cut)) {
        reachedCut = true;
        break;
      }
      if (doc.message && doc.message.content.length > 0) {
        newestFirst.push({
          message: toModelMessage(doc.message),
          order: doc.order,
          stepOrder: doc.stepOrder,
        });
      }
    }
    if (reachedCut || page.isDone) {
      break;
    }
    cursor = page.continueCursor;
  }
  return newestFirst.slice(0, HISTORY_FETCH_MAX).reverse();
};

/** historyMemory's deps for one orchestrator turn. */
export const convexMemoryDeps = (
  ctx: ActionCtx,
  options: {
    agentThreadId: string;
    budget: HistoryBudget;
    modelId: string;
    threadId: Id<"threads">;
  } & Pick<
    MemoryDeps,
    | "onCompactionEnd"
    | "onCompactionStart"
    | "signal"
    | "summarize"
    | "timeoutMs"
  >
): MemoryDeps => {
  const { agentThreadId, modelId, threadId, ...rest } = options;
  return {
    ...rest,
    loadSummary: async (): Promise<StoredSummary | null> => {
      const row = await ctx.runQuery(internal.contextSummaries.get, {
        agentThreadId,
      });
      return row
        ? {
            summary: row.summary,
            order: row.firstKeptOrder,
            stepOrder: row.firstKeptStepOrder,
          }
        : null;
    },
    loadSince: (cut) => loadMessagesSince(ctx, agentThreadId, cut),
    saveSummary: async (saved) => {
      await ctx.runMutation(internal.contextSummaries.save, {
        threadId,
        agentThreadId,
        summary: saved.summary,
        firstKeptOrder: saved.cut.order,
        firstKeptStepOrder: saved.cut.stepOrder,
        tokensBefore: saved.tokensBefore,
        tokensAfter: saved.tokensAfter,
        modelId,
      });
    },
  };
};
