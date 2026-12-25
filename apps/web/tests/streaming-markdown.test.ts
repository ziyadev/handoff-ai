import { describe, expect, test } from "bun:test";
import {
  closeOpenMarks,
  commonPrefixLength,
  createStreamSplitter,
  fadingWords,
  revealAfterChange,
  stepReveal,
  wordEnd,
} from "../src/lib/streaming-markdown";

const REPLY =
  "First paragraph\nwith two lines.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\nAfter the code.\n\n- one\n- two";

describe("createStreamSplitter", () => {
  test("a growing text gives the same parts as the whole text", () => {
    const grown = createStreamSplitter();
    let parts = grown("");
    for (let end = 1; end <= REPLY.length; end += 1) {
      parts = grown(REPLY.slice(0, end));
      expect(parts).toEqual(createStreamSplitter()(REPLY.slice(0, end)));
    }
    expect(parts).toEqual({
      finished: [
        "First paragraph\nwith two lines.",
        "```ts\nconst a = 1;\n\nconst b = 2;\n```",
        "After the code.",
      ],
      tail: "- one\n- two",
    });
  });

  test("finished blocks keep their identity while the tail grows", () => {
    const split = createStreamSplitter();
    const { finished } = split("One.\n\nTwo");
    expect(split("One.\n\nTwo and more").finished).toBe(finished);
  });

  test("a rewritten start begins again", () => {
    const split = createStreamSplitter();
    split("One.\n\nTwo");
    expect(split("Uno.\n\nTwo")).toEqual({ finished: ["Uno."], tail: "Two" });
  });
});

describe("closeOpenMarks", () => {
  test.each([
    ["Some **bold te", "Some **bold te**"],
    ["Some **bold", "Some **bold**"],
    ["Some **", "Some "],
    ["Some *", "Some "],
    ["Run `bun te", "Run `bun te`"],
    ["Run `", "Run "],
    ["Code `a ** b` stays", "Code `a ** b` stays"],
    ["See [the docs](https://exa", "See the docs"],
    ["See [the do", "See the do"],
    ["Done **bold** and `code`.", "Done **bold** and `code`."],
    ["Intro\n##", "Intro"],
    ["Intro\n- ", "Intro"],
    ["Intro\n| a | b |", "Intro"],
    ["Intro\n| a | b |\n| -", "Intro"],
    ["| a | b |\n| - | - |\n| 1", "| a | b |\n| - | - |\n| 1"],
    ["```ts\nconst a = **1", "```ts\nconst a = **1"],
    ["```ts\nconst a\n``", "```ts\nconst a"],
  ])("%j shows as %j", (tail, shown) => {
    expect(closeOpenMarks(tail)).toBe(shown);
  });
});

describe("reveal", () => {
  const run = (total: (ms: number) => number, ms: number) => {
    const lengths: number[] = [];
    let reveal = { length: 0 } as ReturnType<typeof stepReveal>;
    for (let at = 0; at < ms; at += 33) {
      reveal = stepReveal(reveal, total(at), 33);
      lengths.push(reveal.length);
    }
    return lengths;
  };

  test("bursts come out as an even stream, a fraction of a second behind", () => {
    // 100 characters every 140 ms.
    const arrived = (ms: number) => 100 * (1 + Math.floor(ms / 140));
    const lengths = run(arrived, 3000);
    const steps = lengths
      .slice(31)
      .map((at, index) => at - (lengths[30 + index] ?? 0));
    const mean = steps.reduce((sum, step) => sum + step, 0) / steps.length;
    expect(Math.min(...steps)).toBeGreaterThan(mean * 0.5);
    expect(Math.max(...steps)).toBeLessThan(mean * 1.6);
    expect(arrived(2970) - (lengths.at(-1) ?? 0)).toBeLessThan(400);
  });

  test("the end is reached and stays", () => {
    expect(run(() => 280, 2000).at(-1)).toBe(280);
  });

  test("only whole words show until nothing more is coming", () => {
    expect(wordEnd("Hello wor", 9, false)).toBe(6);
    expect(wordEnd("Hello wor", 9, true)).toBe(9);
    expect(wordEnd("Hello wor", 7, true)).toBe(6);
    expect(wordEnd("Hel", 3, false)).toBe(0);
    expect(wordEnd("x".repeat(90), 60, false)).toBe(60);
  });

  test("the shared start survives a correction", () => {
    expect(commonPrefixLength("Hello there", "Hello world")).toBe(6);
    expect(commonPrefixLength("Hello", "Hello world")).toBe(5);
  });
});

describe("fadingWords", () => {
  test("keeps few elements, with keys that don't move", () => {
    const text = Array.from({ length: 95 }, (_, index) => `w${index}`).join(
      " "
    );
    const { settled, words } = fadingWords(text);
    expect(settled + words.map((word) => word.text).join("")).toBe(text);
    expect(words.length).toBeLessThan(40);
    expect(words[0]?.key).toBe(60);
    const more = fadingWords(`${text} next`);
    expect(more.words[0]).toEqual(words.at(0));
  });
});

describe("revealAfterChange", () => {
  const draft = "Sure:\n\n- **one**\n- two";
  test("the message that matches the draft goes on where the reveal is", () => {
    const shared = commonPrefixLength(draft, draft);
    expect(revealAfterChange(draft.length, shared, draft, true)).toBe(
      draft.length
    );
  });

  test("a finished message that differs from the draft is never revealed again", () => {
    // What the posted message used to be: the draft flattened to one line.
    const flattened = "Sure: - **one** - two";
    const shared = commonPrefixLength(draft, flattened);
    expect(shared).toBe(5);
    expect(revealAfterChange(draft.length, shared, flattened, true)).toBe(
      flattened.length
    );
    // Mid-stream, a rewrite goes on from the start both share.
    expect(revealAfterChange(draft.length, shared, flattened, false)).toBe(5);
    // Not revealed that far yet: nothing changes.
    expect(revealAfterChange(3, shared, flattened, true)).toBe(3);
  });
});
