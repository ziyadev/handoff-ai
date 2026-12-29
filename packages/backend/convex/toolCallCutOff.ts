import type {
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";

// A step that hits its output cap in the middle of a tool call ends with
// finishReason "length" and the call's JSON cut off. The provider never
// emits that call (its input doesn't parse), so the step looks like one
// that did nothing: the turn ended with no app and no word on why, or the
// model was nudged into the same oversized call again. This middleware
// turns the cut-off call into a real tool call whose input can't parse;
// the turn's repairToolCall (orchestratorHistory.refuseInvalidToolCall)
// then answers it with `cutOffToolCallText`, a tool error the model acts
// on in the same turn (smaller calls), and calls that finished before it
// in the step still run.

/** One turn's cut-off calls, by tool call id. */
export interface ToolCallCutOffs {
  byId: Map<string, { outputTokens: number; toolName: string }>;
  /** How many calls of this turn were cut off. */
  count: number;
}

export const createToolCallCutOffs = (): ToolCallCutOffs => ({
  byId: new Map(),
  count: 0,
});

/**
 * After this many cut-off calls the turn stops (orchestratorAgent stopWhen):
 * each one is a whole step at the output cap, and the model was already told
 * to make its calls smaller.
 */
export const MAX_CUT_OFF_CALLS = 2;

/** Never valid JSON, so the call always fails to parse and reaches repair. */
const CUT_OFF_INPUT = "<cut off at the output limit>";

const APP_TOOLS: ReadonlySet<string> = new Set(["create_app", "update_app"]);

/** The tool error a cut-off call gets: what happened and what to do. */
export const cutOffToolCallText = (
  toolName: string,
  outputTokens: number
): string => {
  const name = toolName.slice(0, 64);
  const hint = APP_TOOLS.has(toolName)
    ? "Split the app into files: create it with a short index.html first, then add each page, stylesheet and script with its own update_app call (files: write), or change existing files with update_app file edits."
    : "Send less in one call: split the work into several smaller calls.";
  return `Your ${name} call was cut off at ${outputTokens} output tokens (the most one step can write), so it did not run. ${hint}`;
};

const tokensOf = (
  part: Extract<LanguageModelV4StreamPart, { type: "finish" }>,
  fallback: number | undefined
): number => part.usage.outputTokens.total ?? fallback ?? 0;

/**
 * Turns a tool call cut off by the output cap into a call that fails to
 * parse (and records it in `cutOffs`), so the model gets a tool error.
 */
export const toolCallCutOffMiddleware = (
  cutOffs: ToolCallCutOffs
): LanguageModelV4Middleware => ({
  specificationVersion: "v4",
  wrapStream: async ({ doStream, params }) => {
    const result = await doStream();
    // Tool inputs started but not (yet) emitted as calls: id -> tool name.
    const open = new Map<string, string>();
    const stream = result.stream.pipeThrough(
      new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>(
        {
          transform: (part, controller) => {
            if (part.type === "tool-input-start" && !part.providerExecuted) {
              open.set(part.id, part.toolName);
            } else if (part.type === "tool-call") {
              open.delete(part.toolCallId);
            } else if (
              part.type === "finish" &&
              part.finishReason.unified === "length" &&
              open.size > 0
            ) {
              const outputTokens = tokensOf(part, params.maxOutputTokens);
              for (const [id, toolName] of open) {
                cutOffs.byId.set(id, { outputTokens, toolName });
                cutOffs.count += 1;
                controller.enqueue({ type: "tool-input-end", id });
                controller.enqueue({
                  type: "tool-call",
                  toolCallId: id,
                  toolName,
                  input: CUT_OFF_INPUT,
                });
              }
              open.clear();
              // "tool-calls": the step's finished calls run (the AI SDK runs
              // none after "length") and the loop goes on to the next step.
              controller.enqueue({
                ...part,
                finishReason: {
                  unified: "tool-calls",
                  raw: part.finishReason.raw,
                },
              });
              return;
            }
            controller.enqueue(part);
          },
        }
      )
    );
    return { ...result, stream };
  },
});
