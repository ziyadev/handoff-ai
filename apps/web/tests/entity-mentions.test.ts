import { describe, expect, test } from "bun:test";
import type { MentionableApp } from "../src/lib/entity-mentions.ts";
import {
  appMentionables,
  filterEntityMentionables,
  mentionedEntities,
  mentionInputsIn,
  mentionsArg,
} from "../src/lib/entity-mentions.ts";

// @-mentions in the composer (lib/entity-mentions.ts): each app's handle,
// what `@query` lists, the chips for what's in the text, and the typed
// references a message is sent with.

const app = (
  id: string,
  title: string,
  createdAt: number,
  description = `What ${title} is for.`
): MentionableApp => ({
  _id: id,
  title,
  createdAt,
  app: { accent: "green", description, icon: "wallet" },
});

// The Apps list order: used last first.
const APPS = [
  app("a3", "Team tasks", 3),
  app("a1", "Expenses", 1),
  app("a2", "Expenses", 2),
  app("a4", "Research", 4),
];

describe("handles", () => {
  test("each app gets its name's handle; the older one keeps it", () => {
    const items = appMentionables(APPS, ["research"]);
    expect(items.map((item) => [item.id, item.handle])).toEqual([
      ["a3", "team-tasks"],
      ["a1", "expenses"],
      ["a2", "expenses-2"],
      // An agent is called @research: the app is @research-2.
      ["a4", "research-2"],
    ]);
    expect(items[1]).toMatchObject({
      type: "app",
      label: "Expenses",
      icon: "wallet",
      accent: "green",
      detail: "What Expenses is for.",
    });
  });
});

describe("the @ list", () => {
  const items = appMentionables(APPS);

  test("matches the handle or a word of the name, then the inside of a name", () => {
    expect(filterEntityMentionables(items, "").map((item) => item.id)).toEqual([
      "a3",
      "a1",
      "a2",
      "a4",
    ]);
    expect(
      filterEntityMentionables(items, "tas").map((item) => item.id)
    ).toEqual(["a3"]);
    expect(
      filterEntityMentionables(items, "EXP").map((item) => item.id)
    ).toEqual(["a1", "a2"]);
    expect(
      filterEntityMentionables(items, "ear").map((item) => item.id)
    ).toEqual(["a4"]);
    expect(filterEntityMentionables(items, "zzz")).toEqual([]);
    expect(filterEntityMentionables(items, "", 2)).toHaveLength(2);
  });
});

describe("what a message carries", () => {
  const items = appMentionables(APPS);

  test("the apps whose @handle is in the text, by id", () => {
    const text = "Hey, make @team-tasks use the data from @expenses-2.";
    expect(mentionedEntities(text, items).map((item) => item.id)).toEqual([
      "a3",
      "a2",
    ]);
    expect(mentionInputsIn(text, items)).toEqual([
      { type: "app", id: "a3", handle: "team-tasks" },
      { type: "app", id: "a2", handle: "expenses-2" },
    ]);
    // An email or a half-typed handle is no mention.
    expect(mentionInputsIn("mail dana@expenses or @expen", items)).toEqual([]);
    expect(mentionsArg("nothing to see", items)).toEqual({});
    expect(mentionsArg("@expenses", items)).toEqual({
      mentions: [{ type: "app", id: "a1", handle: "expenses" }],
    });
  });
});
