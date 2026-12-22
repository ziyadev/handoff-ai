import { ToolChoiceViolationError } from "ai";

/**
 * The text a model wrote where a tool call was required, or null when `error`
 * is anything else. The AI SDK reports it as a stream error; for a turn it's
 * just a reply that arrived as text, so it isn't a provider failure.
 */
export const textInsteadOfToolCall = (error: unknown): string | null => {
  if (
    !ToolChoiceViolationError.isInstance(error) ||
    error.toolChoice.type === "none"
  ) {
    return null;
  }
  return error.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");
};
