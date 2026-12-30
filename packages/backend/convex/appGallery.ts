import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { appTemplate, templateCreateInput } from "./appTemplates";
import { createArtifact, refOf, refuse } from "./artifacts";
import { requireThreadWriter } from "./threadAccess";
import { createThread, insertActivity, leadKey } from "./threadCore";
import { userKey } from "./threadModel";

// "Start from a template" under Apps (appTemplates.ts): a person picks a
// ready-made app and gets their own copy at once, made through the same
// create path as an agent's create_app (artifacts.createArtifact) with the
// template's sample records, marked so "Clear sample records" removes them.
// It lives in a chat of its own (every artifact belongs to a task or chat):
// the person's pick, then the lead's message with the app's chip. Nobody is
// woken: the web app offers "Ask an agent to adapt it" with a prefilled
// prompt, which starts a chat only if the person sends it.

const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const PICKED = (name: string) => `Start the "${name}" app from a template.`;
const MADE = (name: string) =>
  `Here's "${name}", ready to use, with a few sample records so you can see how it works. Clear them when you're ready, add your own, or tell me how your business works and I'll adapt it.`;

/** Copies a template into the person's apps; returns it and its chat. */
export const createFromTemplate = mutation({
  args: {
    template: v.string(),
    /** The person's today (YYYY-MM-DD): the sample records' dates count from it. */
    today: v.optional(v.string()),
  },
  returns: v.object({ artifactId: v.id("artifacts"), chatId: v.id("threads") }),
  handler: async (ctx, args) => {
    const actor = await requireThreadWriter(ctx, "threadCreate");
    const template =
      appTemplate(args.template) ?? refuse("That template isn't there.");
    const { app, records } = templateCreateInput(template);
    const { name } = app;
    const chat = await createThread(ctx, {
      organizationId: actor.organizationId,
      title: name,
      // Done: nothing to do until the person asks (sending wakes the lead).
      status: "done",
      kind: "chat",
      source: { kind: "manual", label: "Template" },
      createdBy: actor.userId,
      repository: null,
    });
    const person = userKey(actor.userId);
    await insertActivity(ctx, chat, {
      type: "message",
      authorKey: person,
      authorId: person,
      body: PICKED(name),
    });
    const { artifact, content } = await createArtifact(ctx, {
      thread: chat,
      author: person,
      title: name,
      content: { kind: "app", definition: JSON.stringify(app) },
      note: `From the ${name} template`,
      records,
      sample: true,
      ...(args.today && DAY.test(args.today) ? { today: args.today } : {}),
    });
    const lead = await leadKey(ctx, chat);
    await insertActivity(ctx, chat, {
      type: "message",
      authorKey: lead,
      authorId: lead,
      body: MADE(name),
      artifacts: [refOf(artifact, content)],
    });
    return { artifactId: artifact._id, chatId: chat._id };
  },
});
