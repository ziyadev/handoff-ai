import { v } from "convex/values";
import { mutation } from "./_generated/server";
import {
  answersJson,
  answersText,
  askAnswerValidator,
  checkAnswers,
} from "./askFormModel";
import { ownChat } from "./chats";
import { requireThread, requireThreadWriter } from "./threadAccess";
import { isChatThread, threadError } from "./threadModel";
import { postHumanMessage } from "./threads";

// A person submits an ask form (askFormModel.ts) from the form docked above
// the composer, an Inbox row or Home's "Needs you". The answers post as the
// person's message ("Q: … A: …" lines) that answers the ask, like typing a
// reply would, and the agent that asked wakes with them plus the same
// answers as JSON. The settled card keeps the answers for its summary.

/**
 * Answers an open form. Refused once it was answered, replaced or closed
 * (someone else answered first, or the agent asked again), and for a
 * required question left empty.
 */
export const answerAsk = mutation({
  args: {
    threadId: v.id("threads"),
    activityId: v.id("threadActivities"),
    answers: v.array(askAnswerValidator),
  },
  returns: v.object({ activityId: v.id("threadActivities") }),
  handler: async (ctx, { threadId, activityId, answers }) => {
    const actor = await requireThreadWriter(ctx);
    const thread = await requireThread(ctx, threadId, actor.organizationId);
    if (isChatThread(thread) && !ownChat(thread, actor)) {
      throw threadError("not_found", "Chat not found.");
    }
    const ask = await ctx.db.get("threadActivities", activityId);
    if (
      ask?.threadId !== thread._id ||
      ask.type !== "message" ||
      !ask.ask?.questions
    ) {
      throw threadError("not_found", "Those questions are gone.");
    }
    if (ask.ask.state !== "open") {
      throw threadError(
        "invalid",
        ask.ask.state === "answered"
          ? "These questions were already answered."
          : "These questions are no longer open."
      );
    }
    const { questions } = ask.ask;
    let checked: ReturnType<typeof checkAnswers>;
    try {
      checked = checkAnswers(questions, answers);
    } catch (error) {
      throw threadError("invalid", (error as Error).message);
    }
    const posted = await postHumanMessage(
      ctx,
      actor,
      thread,
      answersText(questions, checked),
      [],
      {
        askId: ask._id,
        answers: checked,
        json: answersJson(questions, checked),
      }
    );
    return { activityId: posted.activityId };
  },
});
