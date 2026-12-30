import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  openThoughts,
  stepKey,
  WorkStepList,
  withReasoning,
} from "../src/components/thread/work-steps.tsx";
import type { TurnWork } from "../src/lib/thread-types.ts";

// The reasoning behind a step in the open step list (work-steps.tsx): a
// step the model reasoned through folds its reasoning under its line,
// closed until someone opens it; a step without any shows just its line.

const THOUGHT =
  "They want members and renewals.\n\nA members table first, then a renewals view.";

const work: TurnWork = {
  startedAt: 1000,
  total: 3,
  steps: [
    {
      label: "Thinking",
      phase: "thinking",
      startedAt: 1000,
      endedAt: 5000,
      reasoning: THOUGHT,
    },
    {
      label: "Designing the app",
      phase: "tool",
      startedAt: 5000,
      endedAt: 9000,
    },
    { label: "Thinking", phase: "thinking", startedAt: 9000, endedAt: 9500 },
  ],
};

const list = (turn: TurnWork = work): string =>
  renderToStaticMarkup(<WorkStepList now={10_000} work={turn} />);

const count = (html: string, text: string): number =>
  html.split(text).length - 1;

describe("a step's reasoning", () => {
  test("closed by default: a fold on the step, the text not drawn", () => {
    openThoughts.clear();
    const html = list();
    expect(count(html, 'data-slot="step-reasoning-toggle"')).toBe(1);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('data-slot="step-reasoning"');
    expect(html).not.toContain("members table");
    // Every step still shows its line and time.
    expect(html).toContain("Designing the app");
    expect(html).toContain("4s");
  });

  test("opened: the reasoning reads under its step, as written", () => {
    openThoughts.clear();
    const [first] = work.steps;
    if (!first) {
      throw new Error("no step");
    }
    openThoughts.add(stepKey(work, first));
    const html = list();
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-slot="step-reasoning"');
    expect(html).toContain("whitespace-pre-line");
    expect(html).toContain("A members table first, then a renewals view.");
    openThoughts.clear();
  });

  test("no reasoning from the provider: no fold, no placeholder", () => {
    const plain: TurnWork = {
      ...work,
      steps: work.steps.map(({ reasoning: _text, ...step }) => step),
    };
    const html = list(plain);
    expect(html).not.toContain("step-reasoning");
    expect(html).not.toContain("aria-expanded");
    expect(html).not.toContain("reasoning");
  });

  test("a finished turn's reasoning joins its steps by position", () => {
    const flagged: TurnWork = {
      ...work,
      steps: work.steps.map(({ reasoning, ...step }) =>
        reasoning ? { ...step, reasoned: true as const } : step
      ),
    };
    // Not read yet: the steps show as plain lines, nothing stands in.
    expect(list(withReasoning(flagged, undefined))).not.toContain(
      "step-reasoning"
    );
    const read = withReasoning(flagged, [THOUGHT, null, null]);
    expect(read.steps.map((step) => step.reasoning)).toEqual([
      THOUGHT,
      undefined,
      undefined,
    ]);
    expect(count(list(read), 'data-slot="step-reasoning-toggle"')).toBe(1);
  });
});
