import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation } from "./_generated/server";
import { storedApp } from "./appContent";
import { appTemplate } from "./appTemplates";
import { refOf, refuse, validInput } from "./artifacts";
import { requireThreadWriter } from "./threadAccess";
import { createThread, insertActivity, leadKey } from "./threadCore";
import { userKey } from "./threadModel";

// "Start from a template" under Apps (appTemplates.ts): a person picks a
// starting app and gets it at once, empty. It lives in a chat of its own
// (every artifact belongs to a task or chat): the person's pick, then the
// lead's message with the app's chip. Nobody is woken: the web app offers
// "Ask an agent to adapt it" with a prefilled prompt, which starts a chat
// only if the person sends it.

const PICKED = (name: string) => `Start the "${name}" app from a template.`;
const MADE = (name: string) =>
  `Here's "${name}", ready to use. It's empty for now: add your first records, or tell me how your business works and I'll adapt it.`;

/** Creates an app from a template; returns it and its chat. */
export const createFromTemplate = mutation({
  args: { template: v.string() },
  returns: v.object({ artifactId: v.id("artifacts"), chatId: v.id("threads") }),
  handler: async (ctx, args) => {
    const actor = await requireThreadWriter(ctx, "threadCreate");
    const template =
      appTemplate(args.template) ?? refuse("That template isn't there.");
    const stored = validInput(() => storedApp(template.app));
    const { name } = stored.app;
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
    const now = Date.now();
    const artifactId = await ctx.db.insert("artifacts", {
      organizationId: actor.organizationId,
      threadId: chat._id,
      title: name,
      kind: "app",
      createdBy: person,
      createdAt: now,
      updatedAt: now,
      latestVersion: 1,
      onRowAdded: "nothing",
      rowCount: 0,
      app: stored.card,
    });
    await ctx.db.insert("artifactVersions", {
      artifactId,
      organizationId: actor.organizationId,
      version: 1,
      content: stored.content,
      authorKey: person,
      note: `From the ${name} template`,
      createdAt: now,
    });
    const artifact = (await ctx.db.get(
      "artifacts",
      artifactId
    )) as Doc<"artifacts">;
    const lead = await leadKey(ctx, chat);
    await insertActivity(ctx, chat, {
      type: "message",
      authorKey: lead,
      authorId: lead,
      body: MADE(name),
      artifacts: [refOf(artifact, stored.content)],
    });
    return { artifactId, chatId: chat._id };
  },
});
