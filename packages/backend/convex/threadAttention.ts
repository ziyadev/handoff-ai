import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { clearAgentDraft, clearAgentLive } from "./agentLive";
import type { AgentSays } from "./agentSays";
import {
  agentSaysValidator,
  INFRA_QUESTION_REFUSED,
  isOwnSignIn,
  THIRD_PARTY_NEEDS_FORM,
} from "./agentSays";
import type { AskQuestion, AskQuestionInput } from "./askFormModel";
import {
  askQuestionTypeValidator,
  cleanQuestions,
  questionHeaders,
  sameQuestions,
} from "./askFormModel";
import { REQUEST_QUESTION_MAX } from "./inboxModel";
import {
  hasOpenRequest,
  notifyHumanRequest,
  requestRecipients,
  resolveRequestRows,
  resolveRequestsBy,
} from "./inboxNotify";
import { reportTaskToChat } from "./orchestratorChat";
import { answeredTeamAsks, forwardTeamAsks } from "./teamAsks";
import { teamMembers } from "./teamWorkload";
import { assignableHandles, resolveMember } from "./threadAssign";
import {
  addHumanUser,
  findAgent,
  insertActivity,
  leadKey,
  reloadThread,
  setAgentStatus,
  threadAgents,
} from "./threadCore";
import {
  blockedSignIn,
  checkOrchestratorMessage,
  cleanChoices,
  clipLine,
  openAsks,
  SIGN_IN_ASK_REFUSED,
  sameQuestion,
  settleAsks,
} from "./threadModel";

// Whether a thread needs a person is its own signal, separate from its
// status (In review, Failed or Done need nobody by themselves). The
// thread's `attention` is "needs-you" exactly while something explicitly
// waits on a person: a pending approval, an open request for input
// (request_human below). Cost never does. Only those put
// it in someone's inbox. A person replying in the thread answers the open
// requests; Done/Cancelled settles everything (threadOps.setThreadStatus and
// inboxNotify.notifyThreadStatus run in the same transaction as the close).

/** Quick replies a yes/no question gets when the agent offers none. */
export const YES_NO_CHOICES = ["Approve", "Decline"] as const;
/** A question a yes or a no answers: "Should I…?", "OK to send it?". */
const YES_NO_START =
  /^(?:should|shall|can|could|may|do|does|did|is|are|will|would|want|ok|okay|approve|confirm|proceed|go ahead)\b/iu;
const APPROVE_WORDS = /\b(?:approve|ok|okay|go ahead|proceed|confirm)\b/iu;
const SENTENCE_BREAK = /(?<=[.!?])\s+/u;
/** "A or B?" is a choice, not a yes/no. */
const HAS_OR = /\bor\b/iu;

/**
 * The quick replies an ask gets when the agent gave none: Approve /
 * Decline for a one-line yes/no question (its last sentence ends in "?",
 * starts like "Should I…" or asks to approve, and offers no "A or B"),
 * else none (a free reply).
 */
export const defaultChoices = (question: string): string[] | undefined => {
  const text = question.trim();
  if (!text.endsWith("?")) {
    return;
  }
  const sentences = text.split(SENTENCE_BREAK);
  const last = sentences.at(-1) ?? text;
  if (HAS_OR.test(last)) {
    return;
  }
  return YES_NO_START.test(last) || APPROVE_WORDS.test(last)
    ? [...YES_NO_CHOICES]
    : undefined;
};

/** Statuses that end the work: nothing on the thread waits for anyone. */
export const FINISHED_THREAD: ReadonlySet<string> = new Set([
  "done",
  "cancelled",
]);
/** Approvals read to find one still pending. */
const MAX_APPROVALS_READ = 50;
/** Names listed in the agent's "Waiting for ..." line. */
const MAX_WAITING_NAMES = 2;

const hasPendingApproval = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<boolean> => {
  const rows = await ctx.db
    .query("threadActivities")
    .withIndex("by_threadId_and_type_and_at", (q) =>
      q.eq("threadId", threadId).eq("type", "approval")
    )
    .order("desc")
    .take(MAX_APPROVALS_READ);
  // A request cut off by a restart waits on the person's Try again.
  return rows.some(
    (row) =>
      row.type === "approval" &&
      (row.state === "pending" ||
        (row.supersededReason === "interrupted" && row.retriedAt === undefined))
  );
};

/**
 * Recomputes the thread's `attention` from what explicitly waits on a
 * person (pending approval, open request). A Done/Cancelled
 * thread never needs anyone.
 */
export const settleAttention = async (
  ctx: MutationCtx,
  threadId: Id<"threads">
): Promise<void> => {
  const thread = await ctx.db.get("threads", threadId);
  if (!thread) {
    return;
  }
  const needed =
    !FINISHED_THREAD.has(thread.status) &&
    ((await hasOpenRequest(ctx, threadId)) ||
      (await hasPendingApproval(ctx, threadId)));
  const attention = needed ? "needs-you" : "none";
  if (thread.attention !== attention) {
    await ctx.db.patch("threads", threadId, { attention });
  }
};

/**
 * A person wrote in the thread: the agents' open requests for input are
 * answered (their inbox rows resolve) and the thread's attention settles.
 * Returns the agent keys that asked, so the reply wakes each of them.
 */
export const answerHumanRequests = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  reply?: { answer: string; byKey: string }
): Promise<string[]> => {
  const fromRows = await resolveRequestRows(ctx, threadId);
  // The "Needs your input" cards settle with the reply that answered them.
  const fromAsks = await settleAsks(ctx, threadId, {
    state: "answered",
    answeredBy: reply?.byKey,
    answer: reply?.answer,
  });
  // Teams whose question rode on an answered ask (teamAsks.ts) get the
  // reply too.
  const teams =
    fromAsks.length > 0 ? await answeredTeamAsks(ctx, threadId) : [];
  const askers = [...new Set([...fromRows, ...fromAsks, ...teams])];
  if (askers.length > 0) {
    await settleAttention(ctx, threadId);
  }
  return askers;
};

/** A worker's question is settled (answered, or its session stopped). */
export const settleWorkerQuestion = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  workerKey: string,
  how: { answeredBy?: string; state: "answered" | "closed" } = {
    state: "answered",
  }
): Promise<void> => {
  const resolved = await resolveRequestsBy(ctx, threadId, workerKey);
  const settled = await settleAsks(ctx, threadId, {
    ...how,
    authorKey: workerKey,
  });
  if (resolved || settled.length > 0) {
    await settleAttention(ctx, threadId);
  }
};

const waitingLine = (names: readonly string[]): string => {
  const shown = names.slice(0, MAX_WAITING_NAMES).join(", ");
  const more = names.length - MAX_WAITING_NAMES;
  return `Waiting for ${shown}${more > 0 ? ` +${more}` : ""}`;
};

/** A form's questions cleaned, none for a plain ask, or what's wrong. */
const parseForm = (
  raw: readonly AskQuestionInput[] | undefined
): { questions: AskQuestion[] | undefined } | { error: string } => {
  if (!raw || raw.length === 0) {
    return { questions: undefined };
  }
  try {
    return { questions: cleanQuestions(raw) };
  } catch (error) {
    return { error: `request_human: ${(error as Error).message}` };
  }
};

/** The inbox / notification line: a form says how many questions it asks. */
const requestTitle = (
  question: string,
  questions: readonly AskQuestion[] | undefined,
  says: AgentSays | undefined
): string => {
  // The agent's line for the person, when it stated one.
  const text = says?.forPerson ?? question;
  if (!questions) {
    return text;
  }
  const count =
    questions.length === 1 ? "1 question" : `${questions.length} questions`;
  return `${text} (${count}: ${questionHeaders(questions)})`;
};

/**
 * Why request_human refuses this question, or null when it may be asked.
 * The asking agent states what it is (agentSays.ts): a tool or a limit is
 * Handoff's job, never the person's; another service's account is asked
 * for in a form.
 */
const refuseQuestion = (
  text: string,
  says: AgentSays | undefined,
  hasForm: boolean
): string | null => {
  if (text.length === 0 || text.length > REQUEST_QUESTION_MAX) {
    return `request_human: the question must be 1-${REQUEST_QUESTION_MAX} characters.`;
  }
  if (says?.kind !== "setup-problem") {
    return null;
  }
  if (says.account === "tool") {
    return INFRA_QUESTION_REFUSED;
  }
  if (says.account === "third-party" && !hasForm) {
    return THIRD_PARTY_NEEDS_FORM;
  }
  return null;
};

/**
 * Why request_human refuses this ask, or null. A blocked sign-in already
 * shows its one Reconnect button: no second ask about it.
 */
const refuseAsk = async (
  ctx: MutationCtx,
  threadId: Id<"threads">,
  text: string,
  says: AgentSays | undefined,
  questions: readonly unknown[] | undefined
): Promise<string | null> => {
  const refused = refuseQuestion(text, says, (questions?.length ?? 0) > 0);
  if (refused) {
    return refused;
  }
  return isOwnSignIn(says) && (await blockedSignIn(ctx, threadId))
    ? SIGN_IN_ASK_REFUSED
    : null;
};

/**
 * request_human: an agent needs a person's input to go on (a decision, a
 * review it can't give, a conflict it can't resolve, access only a person
 * has). Posts the question as the agent's message (@mentioning who it asks),
 * flags the thread needs-you, marks the agent waiting and puts a standing
 * `request` row in each recipient's inbox. Recipients: the member named in
 * `user`, else the assignee, the on-call, the thread's people (see
 * inboxNotify.requestRecipients). Refused on a Done/Cancelled thread.
 */
export const requestHuman = internalMutation({
  args: {
    threadId: v.id("threads"),
    question: v.string(),
    /** Member handle, email, name or user id; omitted = the default chain. */
    user: v.optional(v.string()),
    authorKey: v.optional(v.string()),
    /** Quick replies (2-4 short labels) shown as buttons on the card. */
    choices: v.optional(v.array(v.string())),
    /** What the agent states for the person (agentSays.ts). */
    says: v.optional(agentSaysValidator),
    /** A form: 1-6 questions answered in one go (askFormModel.ts). */
    questions: v.optional(
      v.array(
        v.object({
          header: v.optional(v.string()),
          question: v.string(),
          type: v.optional(askQuestionTypeValidator),
          choices: v.optional(
            v.array(
              v.object({
                label: v.string(),
                description: v.optional(v.string()),
              })
            )
          ),
          placeholder: v.optional(v.string()),
          optional: v.optional(v.boolean()),
        })
      )
    ),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      activityId: v.id("threadActivities"),
      /** Names of the people asked. */
      asked: v.array(v.string()),
      /** The same question was already open: nothing new was posted. */
      duplicate: v.optional(v.boolean()),
      /** How many questions the form asks (forms only). */
      questions: v.optional(v.number()),
    }),
    v.object({ ok: v.literal(false), error: v.string() })
  ),
  handler: async (
    ctx,
    {
      threadId,
      question,
      user,
      authorKey,
      choices,
      questions: rawQuestions,
      says,
    }
  ) => {
    const thread = await reloadThread(ctx, threadId);
    if (FINISHED_THREAD.has(thread.status)) {
      return {
        ok: false as const,
        error:
          "request_human: the thread is closed, so nobody needs to be asked.",
      };
    }
    const text = question.trim();
    const refused = await refuseAsk(ctx, thread._id, text, says, rawQuestions);
    if (refused) {
      return { ok: false as const, error: refused };
    }
    const form = parseForm(rawQuestions);
    if ("error" in form) {
      return { ok: false as const, error: form.error };
    }
    const { questions } = form;
    const author = authorKey ?? (await leadKey(ctx, thread));
    const agents = await threadAgents(ctx, thread._id);
    const members = await teamMembers(
      ctx,
      thread.organizationId,
      agents.map((agent) => agent.key)
    );
    const named = user?.trim() ? resolveMember(members, user) : null;
    if (user?.trim() && !named) {
      return {
        ok: false as const,
        error: `request_human: no member "${clipLine(user, 60)}". Members: ${assignableHandles(members)}.`,
      };
    }
    const recipients = await requestRecipients(
      ctx,
      thread,
      author,
      named?.userId
    );
    const asked = members.filter((member) =>
      recipients.includes(member.userId)
    );
    if (asked.length === 0) {
      return {
        ok: false as const,
        error:
          "request_human: there is nobody in this workspace to ask. Say what's blocked in a message instead.",
      };
    }
    let checked: string;
    try {
      checked = checkOrchestratorMessage(text);
    } catch (error) {
      return {
        ok: false as const,
        error: `request_human: ${(error as Error).message.replace("post_message: ", "")}`,
      };
    }
    // One open ask per agent: the same question again keeps the open card;
    // a new one replaces it.
    const [open] = await openAsks(ctx, thread._id, author);
    if (
      open &&
      sameQuestion(open.body, checked) &&
      sameQuestions(open.ask?.questions, questions)
    ) {
      await clearAgentDraft(ctx, thread._id, author);
      return {
        ok: true as const,
        activityId: open._id,
        asked: asked.map((member) => member.name),
        duplicate: true,
      };
    }
    await settleAsks(ctx, thread._id, {
      state: "superseded",
      authorKey: author,
    });
    // A form's questions carry their own choices: no quick replies.
    const quickReplies = questions
      ? undefined
      : (cleanChoices(choices) ?? defaultChoices(checked));
    const activityId = await insertActivity(ctx, thread, {
      type: "message",
      authorKey: author,
      authorId: author,
      body: checked,
      ...(says ? { says } : {}),
      ask: {
        state: "open",
        userIds: asked.map((member) => member.userId),
        ...(quickReplies ? { choices: quickReplies } : {}),
        ...(questions ? { questions } : {}),
      },
    });
    await clearAgentDraft(ctx, thread._id, author);
    // The lead's ask carries every team question waiting on it.
    if (author === (await leadKey(ctx, thread))) {
      await forwardTeamAsks(ctx, thread._id, activityId);
    }
    for (const member of asked) {
      // biome-ignore lint/performance/noAwaitInLoops: a few people per request.
      await addHumanUser(ctx, thread, member.userId);
    }
    // One inbox row and one notification per form, not per question.
    const title = requestTitle(text, questions, says);
    await notifyHumanRequest(ctx, thread, {
      activityId,
      actorKey: author,
      question: title,
      recipients: asked.map((member) => member.userId),
    });
    await ctx.db.patch("threads", thread._id, { attention: "needs-you" });
    // A task started from a chat asks there too, where the person is.
    await reportTaskToChat(ctx, thread, "needs-person", text);
    const asker = await findAgent(ctx, thread._id, author);
    if (asker) {
      await setAgentStatus(
        ctx,
        asker,
        "needs-you",
        waitingLine(asked.map((member) => member.name))
      );
      await clearAgentLive(ctx, thread._id, asker.key);
    }
    return {
      ok: true as const,
      activityId,
      asked: asked.map((member) => member.name),
      ...(questions ? { questions: questions.length } : {}),
    };
  },
});
