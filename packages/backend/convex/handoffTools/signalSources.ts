import { z } from "zod";
import { internal } from "../_generated/api";
import type { TestTarget } from "../signalSources";
import {
  createSourceWithReveal,
  deliverTest,
  setSourceStatus,
  toView,
} from "../signalSources";
import { handoffError } from "./actor";
import { actionTool, readTool, targetId, writeTool } from "./define";
import { resolveSource, workspaceSources } from "./refs";
import { sourceKindEnum, sourceRef } from "./schemas";

// Signal sources (webhooks and vendors signals come from). A plain secret
// never goes into a tool result: `sources_create_webhook` returns a one-time
// reveal link a `signal:manage` member opens in the web app.

const sourceSummary = (view: ReturnType<typeof toView>) => ({
  id: view._id,
  name: view.name,
  kind: view.kind,
  status: view.status,
  url: view.url,
  secretHint: view.secretHint ?? null,
  lastEventAt: view.lastEventAt ?? null,
});

export const sourcesList = readTool({
  name: "sources_list",
  area: "sources",
  title: "List signal sources",
  description:
    "Signal sources: kind, status, ingest URL and the last 4 characters of the secret (never the secret).",
  capability: "member",
  input: z.object({}),
  read: async (ctx, scope) => ({
    sources: (await workspaceSources(ctx, scope.organizationId))
      .sort((a, b) => a._creationTime - b._creationTime)
      .map((row) => sourceSummary(toView(row))),
  }),
});

const MANUAL_KINDS = sourceKindEnum.exclude(["github", "sentry"]);

export const sourcesCreateWebhook = actionTool({
  name: "sources_create_webhook",
  area: "sources",
  title: "Create a webhook signal source",
  description:
    "Create a signed webhook source. Returns its ingest URL and a one-time link where a person sees the secret (never the secret).",
  capability: "signal:manage",
  backs: ["signalSources:create"],
  input: z.object({
    name: z.string().min(1).max(64),
    kind: MANUAL_KINDS.optional().describe("Default webhook."),
    config: z.record(z.string(), z.string()).optional(),
  }),
  preview: (_ctx, _scope, input) =>
    Promise.resolve({
      target: { kind: "signal_source", ref: input.name, label: input.name },
      summary: `Create the ${input.kind ?? "webhook"} source "${input.name}"`,
      before: {},
      after: { name: input.name, kind: input.kind ?? "webhook" },
    }),
  run: async (ctx, scope, input) => {
    const created = await createSourceWithReveal(ctx, scope, {
      kind: input.kind ?? "webhook",
      name: input.name,
      config: input.config ?? {},
    });
    return {
      ...created,
      note: "The signing secret is not shown here. Share revealUrl with a person who can manage signal sources; it works once, for 15 minutes.",
    };
  },
});

const statusInput = z.object({
  source: sourceRef,
  status: z.enum(["active", "paused"]),
});

export const sourcesSetStatus = writeTool({
  name: "sources_set_status",
  area: "sources",
  title: "Pause or resume a signal source",
  description:
    "Pause a signal source (deliveries are accepted and dropped) or resume it.",
  capability: "signal:manage",
  backs: ["signalSources:setStatus"],
  idempotent: true,
  input: statusInput,
  preview: async (ctx, scope, input) => {
    const source = await resolveSource(ctx, scope.organizationId, input.source);
    if (source.status === "needs-setup" && input.status === "active") {
      throw handoffError("invalid", "Finish setting up this source first.");
    }
    return {
      target: { kind: "signal_source", ref: source._id, label: source.name },
      summary: `${input.status === "paused" ? "Pause" : "Resume"} the source "${source.name}"`,
      before: { status: source.status },
      after: { status: input.status },
    };
  },
  apply: async (ctx, scope, input) => {
    const source = await resolveSource(ctx, scope.organizationId, input.source);
    await setSourceStatus(ctx, source, input.status);
    return { source: source.name, status: input.status };
  },
});

export const sourcesSendTest = actionTool({
  name: "sources_send_test",
  area: "sources",
  title: "Send a test event to a signal source",
  description:
    "Post a signed test event to a source's ingest route and return what it answered (checks delivery works).",
  capability: "signal:manage",
  backs: ["signalSources:sendTest"],
  input: z.object({ source: sourceRef }),
  preview: async (ctx, scope, input) => {
    const source = await resolveSource(ctx, scope.organizationId, input.source);
    return {
      target: {
        kind: "signal_source",
        ref: source._id,
        label: source.name,
        id: source._id,
      },
      summary: `Send a test event to "${source.name}"`,
      before: {},
      after: { testEvent: true },
    };
  },
  run: async (ctx, scope, _input, preview) => {
    const id = targetId(preview, "signalSources");
    const target: TestTarget = await ctx.runMutation(
      internal.signalSources.prepareTestAs,
      { organizationId: scope.organizationId, userId: scope.userId, id }
    );
    return await deliverTest(ctx, id, target);
  },
});

export const SOURCE_TOOLS = [
  sourcesList,
  sourcesCreateWebhook,
  sourcesSetStatus,
  sourcesSendTest,
];
