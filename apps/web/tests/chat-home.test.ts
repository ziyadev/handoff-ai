import { describe, expect, test } from "bun:test";
import { newChatPlaceholders } from "../src/components/chat/composer/composer-logic.ts";
import {
  homeSuggestions,
  placeTasks,
  recentPreview,
  shortDuration,
} from "../src/lib/chat-home.ts";
import { folderTail } from "../src/lib/repo-label.ts";

const DEV_IDEAS = /bug|feature|code|test/iu;

describe("homeSuggestions", () => {
  test("a new workspace is offered a team, then the general ideas", () => {
    const picks = homeSuggestions({ folders: [], needsYou: 0, running: 0 });
    expect(picks.map((pick) => pick.title)).toEqual([
      "Set up a team for your work",
      "Research a topic",
      "Draft something",
      "Plan a project",
    ]);
    expect(picks[0]?.action).toBe("new-team");
    expect(picks.every((pick) => pick.repositoryId === undefined)).toBe(true);
  });

  test("no idea speaks of bugs, features or code", () => {
    const picks = homeSuggestions({ folders: [], needsYou: 0, running: 0 });
    for (const pick of picks) {
      expect(`${pick.title} ${pick.detail} ${pick.text}`).not.toMatch(
        DEV_IDEAS
      );
    }
  });

  test("each picked kind of work brings its own ideas", () => {
    const picks = homeSuggestions({
      folders: [],
      needsYou: 0,
      running: 0,
      works: ["support", "video"],
    });
    expect(picks.slice(0, 2).map((pick) => pick.template)).toEqual([
      "support",
      "video",
    ]);
    expect(picks[0]?.title).toBe("Draft replies to new questions");
    expect(picks.some((pick) => pick.action === "new-team")).toBe(false);
  });

  test("Something else offers to set up a team for it", () => {
    const picks = homeSuggestions({
      folders: [],
      needsYou: 0,
      running: 0,
      otherWork: "Plan our events and book the venues",
    });
    expect(picks[0]).toMatchObject({
      action: "new-team",
      title: "Set up a team for it",
      text: "Plan our events and book the venues",
    });
  });

  test("git folders, waiting items and running agents come first", () => {
    const picks = homeSuggestions({
      folders: [
        { _id: "r1", name: "web", code: true },
        { _id: "r2", name: "api", code: true },
      ],
      needsYou: 2,
      running: 1,
      works: ["software"],
    });
    expect(picks).toHaveLength(4);
    expect(picks[0]?.kind).toBe("needs");
    expect(picks[0]?.detail).toBe("2 waiting on you");
    expect(picks[1]).toMatchObject({
      kind: "changes",
      repositoryId: "r1",
      title: "Summarize what changed in web",
    });
    expect(picks[2]).toMatchObject({ kind: "tests", repositoryId: "r1" });
    // The person's own work keeps a place.
    expect(picks[3]?.template).toBe("software");
  });

  test("a plain folder gets no history or tests ideas", () => {
    const picks = homeSuggestions({
      folders: [{ _id: "r1", name: "notes", code: false }],
      needsYou: 0,
      running: 0,
      works: ["marketing"],
    });
    expect(picks[0]).toMatchObject({
      kind: "explain",
      title: "Summarize what's in notes",
    });
    expect(picks.some((pick) => pick.kind === "tests")).toBe(false);
    expect(picks.some((pick) => pick.kind === "changes")).toBe(false);
    expect(picks.slice(1).every((pick) => pick.kind === "idea")).toBe(true);
  });
});

describe("ideas that fit the person", () => {
  test("a git folder of someone who doesn't build software: no tests or history", () => {
    const picks = homeSuggestions({
      folders: [
        { _id: "r1", name: "my-project", code: true },
        { _id: "r2", name: "orders", code: true },
      ],
      needsYou: 0,
      running: 0,
      works: ["support"],
    });
    for (const pick of picks) {
      expect(`${pick.title} ${pick.detail} ${pick.text}`).not.toMatch(
        DEV_IDEAS
      );
    }
    expect(picks[0]).toMatchObject({
      kind: "explain",
      title: "Summarize what's in my-project",
    });
  });

  test("the composer's hints follow the kinds of work picked", () => {
    const support = newChatPlaceholders(["support"]);
    expect(support).toContain("Draft replies to new questions…");
    const everyday = newChatPlaceholders([]);
    for (const hint of [...support, ...everyday]) {
      expect(hint).not.toMatch(DEV_IDEAS);
    }
    expect(newChatPlaceholders(["software"])).toContain("Fix a bug…");
  });
});

describe("shortDuration", () => {
  test("seconds, minutes, hours", () => {
    expect(shortDuration(-5)).toBe("0s");
    expect(shortDuration(8000)).toBe("8s");
    expect(shortDuration(4 * 60_000 + 10_000)).toBe("4m");
    expect(shortDuration(3_600_000)).toBe("1h");
    expect(shortDuration(3_600_000 + 12 * 60_000)).toBe("1h 12m");
  });
});

describe("folderTail", () => {
  test("the last part of a path", () => {
    expect(folderTail("/home/sam/code/app/")).toBe("app");
    expect(folderTail("C:\\Users\\sam\\Desktop\\notes")).toBe("notes");
    expect(folderTail("plain")).toBe("plain");
  });
});

describe("placeTasks", () => {
  // Handoff's replies only (the viewer's messages never carry a card).
  const replies = [
    { id: "a", time: 10 },
    { id: "b", time: 20 },
    { id: "c", time: 30 },
  ];

  test("each task's card goes once, under the reply that started it", () => {
    const { after, pending } = placeTasks(replies, [
      { id: "t2", createdAt: 18 },
      { id: "t1", createdAt: 5 },
      { id: "t3", createdAt: 19 },
    ]);
    expect(pending).toEqual([]);
    expect(after.get("a")?.map((task) => task.id)).toEqual(["t1"]);
    expect(after.get("b")?.map((task) => task.id)).toEqual(["t2", "t3"]);
    expect(after.has("c")).toBe(false);
    const cards = [...after.values()].flat().map((task) => task.id);
    expect(cards.toSorted()).toEqual(["t1", "t2", "t3"]);
  });

  test("later replies that mention a task get no card of their own", () => {
    // Two tasks, then three replies that only talk about them.
    const { after } = placeTasks(
      [...replies, { id: "d", time: 40 }, { id: "e", time: 50 }],
      [
        { id: "HND-1", createdAt: 9 },
        { id: "HND-2", createdAt: 25 },
      ]
    );
    expect([...after.keys()]).toEqual(["a", "c"]);
    expect(after.has("d")).toBe(false);
    expect(after.has("e")).toBe(false);
  });

  test("a task whose reply isn't posted yet waits at the end", () => {
    const { after, pending } = placeTasks(replies, [{ createdAt: 31 }]);
    expect(pending).toHaveLength(1);
    expect(after.size).toBe(0);
    expect(placeTasks([], [{ createdAt: 1 }]).pending).toHaveLength(1);
  });
});

describe("recentPreview", () => {
  test("markdown links keep their label", () => {
    expect(
      recentPreview('[HND-5](/threads/hnd-5) "Add HELLO.md" is **done**')
    ).toBe('HND-5 "Add HELLO.md" is done');
    expect(recentPreview(null)).toBe("");
  });
});
