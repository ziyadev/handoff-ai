import { expect, test } from "bun:test";
import { filterMentionables } from "../src/components/chat/composer/composer-logic.ts";
import {
  answeringTalkable,
  asChatAnswerers,
  mentionedTalkable,
  parseWithParam,
  talkableFor,
  talkablesOf,
  targetOf,
  thinkingTalkable,
  withParamOf,
} from "../src/components/chat/composer/talk-to.ts";
import { answerersOf } from "../src/lib/timeline-rows.ts";

const items = talkablesOf(
  [
    {
      _id: "o2",
      slug: "research",
      name: "Research Lead",
      charter: "Finds things out",
      isLead: false,
    },
    {
      _id: "o1",
      slug: "handoff",
      name: "Handoff",
      charter: "Leads",
      isLead: true,
    },
  ],
  [
    {
      _id: "r1",
      slug: "trend-scout",
      name: "Trend Scout",
      purpose: "Spots trends",
    },
    { _id: "r2", slug: "research", name: "Researcher", purpose: "Digs in" },
  ]
);

test("the lead comes first, then orchestrators, then agent roles", () => {
  expect(items.map((item) => `${item.kind}:${item.handle}`)).toEqual([
    "orchestrator:handoff",
    "orchestrator:research",
    "role:trend-scout",
    "role:research",
  ]);
  expect(filterMentionables(items, "tre").map((item) => item.name)).toEqual([
    "Trend Scout",
  ]);
});

test("an @mention picks who answers; orchestrators win a shared handle", () => {
  expect(mentionedTalkable(items, "@trend-scout what's hot?")?.name).toBe(
    "Trend Scout"
  );
  expect(mentionedTalkable(items, "ask @Research, please")?.name).toBe(
    "Research Lead"
  );
  expect(mentionedTalkable(items, "mail dana@research.io")).toBeUndefined();
  expect(mentionedTalkable(items, "@sam and @trend-scout")?.id).toBe("r1");
  expect(mentionedTalkable(items, "no mention here")).toBeUndefined();
});

test("targets: the lead is null, others by kind and id", () => {
  const [lead, research, scout] = items;
  expect(lead && targetOf(lead)).toBeNull();
  expect(research && targetOf(research)).toEqual({
    kind: "orchestrator",
    orchestratorId: "o2",
  });
  expect(scout && targetOf(scout)).toEqual({ kind: "role", roleId: "r1" });
  expect(talkableFor(items, null)?.name).toBe("Handoff");
  expect(talkableFor(items, { kind: "role", roleId: "r2" })?.name).toBe(
    "Researcher"
  );
  expect(talkableFor(items, { kind: "role", roleId: "gone" })).toBeUndefined();
  expect(
    answeringTalkable(items, { orchestratorId: "o1", roleId: "r1" })?.name
  ).toBe("Trend Scout");
  expect(
    answeringTalkable(items, { orchestratorId: "o2", roleId: null })?.name
  ).toBe("Research Lead");
});

test("?with= starts a chat with an orchestrator or an agent", () => {
  expect(parseWithParam("role:trend-scout")).toEqual({
    kind: "role",
    slug: "trend-scout",
  });
  expect(parseWithParam("orchestrator:research")).toEqual({
    kind: "orchestrator",
    slug: "research",
  });
  expect(parseWithParam("team:x")).toBeUndefined();
  expect(parseWithParam(42)).toBeUndefined();
  expect(withParamOf({ kind: "role", handle: "trend-scout" })).toBe(
    "role:trend-scout"
  );
});

test("the thinking row follows who the chat talks to, not the workspace lead", () => {
  const agents = [
    {
      id: "handoff",
      kind: "orchestrator",
      isLead: true,
      handle: "handoff",
      status: "done",
    },
    {
      id: "fixer",
      kind: "orchestrator",
      isLead: false,
      handle: "fixer",
      status: "done",
    },
    { id: "w1", kind: "worker", handle: "w1", status: "done" },
  ];
  const switched = asChatAnswerers(agents, "fixer");
  expect(
    switched.filter((agent) => agent.isLead).map((agent) => agent.id)
  ).toEqual(["fixer"]);
  expect(answerersOf("hello", switched, false)).toEqual(["fixer"]);
  expect(answerersOf("@handoff hi", switched, false)).toEqual(["handoff"]);
  // Not in the agents yet (just handed over, or not joined): nobody shows as
  // asked, never the one who handed over.
  expect(
    answerersOf("hello", asChatAnswerers(agents, "nobody"), false)
  ).toEqual([]);
  expect(answerersOf("hello", asChatAnswerers(agents, null), false)).toEqual(
    []
  );
  // A mention still asks the one it names.
  expect(
    answerersOf("@handoff hi", asChatAnswerers(agents, "nobody"), false)
  ).toEqual(["handoff"]);
  // Not loaded yet: left as it is.
  expect(
    answerersOf("hello", asChatAnswerers(agents, undefined), false)
  ).toEqual(["handoff"]);
});

test("thinking shows whoever answers, also before the chat exists", () => {
  const [lead, , scout] = items;
  // A new chat whose first message @mentions someone: they think, not Handoff.
  expect(
    thinkingTalkable(items, {
      answering: undefined,
      firstText: "@trend-scout what's hot?",
      value: lead,
    })?.name
  ).toBe("Trend Scout");
  // No mention: the one the new chat talks to.
  expect(
    thinkingTalkable(items, {
      answering: undefined,
      firstText: "hello",
      value: scout,
    })?.name
  ).toBe("Trend Scout");
  // In a chat, whoever answers now wins over the first message.
  expect(
    thinkingTalkable(items, {
      answering: lead,
      firstText: "@trend-scout hi",
      value: scout,
    })?.name
  ).toBe("Handoff");
});
