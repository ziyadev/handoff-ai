import { expect, test } from "bun:test";
import { ToolChoiceViolationError } from "ai";
import { textInsteadOfToolCall } from "../convex/orchestratorPlainText";

// GLM gets tool_choice "required" but sometimes answers in plain text. The AI
// SDK reports that as a stream error; the turn must read it as a reply, not
// as "The model provider had an error" and a retry.

const violation = (type: "none" | "required") =>
  new ToolChoiceViolationError({
    content: [
      { type: "reasoning", text: "private" },
      { type: "text", text: "It is " },
      { type: "text", text: "fixed." },
    ],
    finishReason: "stop",
    modelId: "z-ai/glm-5.3",
    provider: "openrouter",
    toolChoice: { type },
  });

test("plain text where a tool call was required is the reply", () => {
  expect(textInsteadOfToolCall(violation("required"))).toBe("It is fixed.");
});

test("other errors stay errors", () => {
  expect(textInsteadOfToolCall(violation("none"))).toBeNull();
  expect(textInsteadOfToolCall(new Error("overloaded"))).toBeNull();
});
