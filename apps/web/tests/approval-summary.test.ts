import { expect, test } from "bun:test";
import type {
  ApprovalSource,
  PlainApproval,
} from "@handoff/backend/convex/approvalPlain";
import {
  clientPurpose,
  describeApproval,
  factLine,
} from "@handoff/backend/convex/approvalPlain";
import { inboxTitle } from "../src/lib/approval-summary";

// Every approval reads as a plain question a non-technical person can answer:
// a generated headline, facts in words, and no field names or raw ids.

/** Words that must never reach the headline, sentence or facts. */
const LEAKS = [
  "askFirst",
  "harness",
  "edit-code",
  "read-only",
  "antigravity:",
  "gemini-3",
  "orchestratorId",
  "inputHash",
  "permission:",
  "undefined",
  "null",
  "[object",
  "{",
  "_id",
  "HND-",
];

const ROLE = {
  name: "Poster Designer",
  purpose: "Designs posters and social images for launches.",
  instructions: "Use the brand colours. Keep text short.",
  harness: "antigravity",
  permission: "edit-code",
  askFirst: [
    "spending money",
    "posting anything",
    "emailing customers",
    "deleting files",
    "signing up for services",
  ],
};

const workspace = (
  tool: string,
  input: Record<string, unknown>,
  change: {
    after?: Record<string, unknown>;
    before?: Record<string, unknown>;
    label?: string;
    ref?: string;
    kind?: string;
  } = {}
): ApprovalSource => ({
  question: "",
  detail: "",
  purpose: {
    kind: "workspace_change",
    tool,
    summary: `${tool} technical summary`,
    inputHash: "abc123",
    input,
    capability: "agent:manage",
  },
  change: {
    target: {
      kind: change.kind ?? "role",
      ref: change.ref ?? "poster-designer",
      label: change.label ?? "Poster Designer",
    },
    before: change.before ?? {},
    after: change.after ?? {},
  },
});

const visibleText = (plain: PlainApproval): string =>
  [
    plain.headline,
    plain.sentence ?? "",
    ...plain.facts.flatMap((fact) => [fact.label, ...fact.items]),
    ...plain.changes.map((change) => change.text),
    ...plain.agents.flatMap((agent) => [agent.name, agent.runsOn ?? ""]),
    plain.yes,
    plain.no,
  ].join("\n");

const expectPlain = (plain: PlainApproval) => {
  expect(plain.headline.length).toBeGreaterThan(5);
  expect(plain.headline.endsWith("?")).toBe(true);
  const text = visibleText(plain);
  for (const leak of LEAKS) {
    expect({ leak, found: text.includes(leak) }).toEqual({
      leak,
      found: false,
    });
  }
};

const WORKSPACE_TOOLS = [
  "roles_create",
  "roles_update",
  "roles_archive",
  "roles_set_thread_override",
  "orchestrators_create",
  "orchestrators_update",
  "orchestrators_set_grants",
  "orchestrators_set_status",
  "orchestrators_archive",
  "rules_create",
  "rules_update",
  "rules_reorder",
  "rules_delete",
  "rules_set_enabled",
  "threads_create",
  "threads_assign",
  "threads_set_status",
  "threads_schedule_start",
  "threads_cancel_scheduled_start",
  "threads_update",
  "repos_set_role_access",
  "repos_update_setup",
  "repos_prepare",
  "repos_cancel_prep",
  "sources_create_webhook",
  "sources_send_test",
  "sources_set_status",
  "signals_open_thread",
  "signals_set_status",
  "mcps_set_tools_enabled",
  "memory_save",
  "memory_update",
  "memory_archive",
  "something_new_later",
];

test("every workspace change gets a plain headline without field names", () => {
  for (const tool of WORKSPACE_TOOLS) {
    const plain = describeApproval(
      workspace(
        tool,
        { ...ROLE, title: "Spring launch" },
        {
          before: { ...ROLE, permission: "read-only" },
          after: { team: "Marketing", ...ROLE },
        }
      )
    );
    expectPlain(plain);
  }
});

test("the Poster Designer case reads like a person wrote it", () => {
  const plain = describeApproval(
    workspace(
      "roles_create",
      { orchestrator: "marketing", ...ROLE },
      {
        after: { team: "Marketing", ...ROLE },
      }
    )
  );
  expect(plain.headline).toBe("Add a Poster Designer to your Marketing team?");
  expect(plain.sentence).toContain("Designs posters");
  expect(plain.yes).toBe("Yes, add it");
  expect(plain.no).toBe("Not now");
  const labels = plain.facts.map((fact) => fact.label);
  expect(labels).toContain("Will ask you before");
  expect(labels).toContain("Runs on");
  const asks = plain.facts.find((fact) => fact.icon === "asks");
  expect(asks && factLine(asks)).toBe(
    "spending money, posting anything, emailing customers, … (+2)"
  );
  const runs = plain.facts.find((fact) => fact.icon === "runs");
  expect(runs?.items[0]).toContain("Antigravity");
  expectPlain(plain);
});

test("a role update lists only what changes, in words", () => {
  const plain = describeApproval(
    workspace(
      "roles_update",
      { role: "copywriter", instructions: "Write in a warmer voice." },
      {
        label: "Copywriter",
        ref: "copywriter",
        before: { instructions: "Write short.", askFirst: ["spending money"] },
        after: {
          instructions: "Write in a warmer voice.",
          askFirst: ["spending money", "posting anything"],
        },
      }
    )
  );
  expect(plain.headline).toBe("Change how Copywriter works?");
  const texts = plain.changes.map((change) => change.text);
  expect(texts.some((text) => text.includes("instructions"))).toBe(true);
  expect(texts.some((text) => text.includes("posting anything"))).toBe(true);
  expect(plain.edit).toEqual({ kind: "role", slug: "copywriter" });
  expectPlain(plain);
});

test("several roles for one team become one team proposal", () => {
  const roles = [
    ROLE,
    { ...ROLE, name: "Copywriter", purpose: "Writes launch copy." },
    { ...ROLE, name: "Scheduler", purpose: "Plans posting times." },
  ];
  const plain = describeApproval(
    workspace(
      "roles_create_many",
      { orchestrator: "marketing", roles },
      {
        kind: "team_roles",
        ref: "marketing",
        label: "Marketing",
        after: { team: "Marketing", newTeam: true, roles },
      }
    )
  );
  expect(plain.headline).toBe("Create your Marketing team (3 agents)?");
  expect(plain.yes).toBe("Yes, create the team");
  expect(plain.agents.map((agent) => agent.name)).toEqual([
    "Poster Designer",
    "Copywriter",
    "Scheduler",
  ]);
  expect(plain.edit).toEqual({ kind: "team", slug: "marketing" });
  expectPlain(plain);

  const added = describeApproval(
    workspace(
      "roles_create_many",
      { roles: roles.slice(0, 2) },
      {
        kind: "team_roles",
        ref: "marketing",
        label: "Marketing",
        after: { team: "Marketing", newTeam: false },
      }
    )
  );
  expect(added.headline).toBe("Add 2 agents to your Marketing team?");
  expect(added.yes).toBe("Yes, add them");
});

test("the client copy of a team proposal drops each role's instructions", () => {
  const source = workspace("roles_create_many", { roles: [ROLE, ROLE] });
  const purpose = source.purpose && clientPurpose(source.purpose);
  const input =
    purpose?.kind === "workspace_change"
      ? (purpose.input as { roles: Record<string, unknown>[] })
      : undefined;
  expect(input?.roles).toHaveLength(2);
  expect(input?.roles[0]?.instructions).toBeUndefined();
  expect(input?.roles[0]?.name).toBe("Poster Designer");
});

test("every gated step reads as the agent's own sentence, one yes for all kinds", () => {
  const about = {
    question: "I'm about to post the spring sale on our Instagram.",
    detail: "Three photos and the caption we wrote together.",
    canUndo: false,
    askFirst: "posting anything public",
  };
  const kinds: ApprovalSource["purpose"][] = [
    undefined,
    { kind: "step", agent: "writer" },
    { kind: "open_pr", agent: "fixer" },
    { kind: "mark_ready", agent: "fixer" },
    { kind: "merge", agent: "fixer" },
    { kind: "mcp_write", tool: "mcp__linear__create_issue" },
    { kind: "update_role", role: "copywriter", harness: "antigravity" },
    { kind: "delegate", agent: "researcher" },
  ] as ApprovalSource["purpose"][];
  for (const purpose of kinds) {
    const plain = describeApproval({ ...about, purpose } as ApprovalSource);
    expect(plain.headline).toBe(
      "I'm about to post the spring sale on our Instagram."
    );
    expect(plain.sentence).toBe(
      "Three photos and the caption we wrote together."
    );
    expect(plain.yes).toBe("Yes, go ahead");
    expect(plain.no).toBe("Not now");
    expect(plain.destructive).toBe(true);
    expect(plain.facts).toContainEqual({
      icon: "warning",
      label: "Afterwards",
      items: ["it can't be undone"],
    });
    expect(plain.facts).toContainEqual({
      icon: "asks",
      label: "You asked to be asked before",
      items: ["posting anything public"],
    });
    const text = visibleText(plain);
    for (const leak of [
      ...LEAKS,
      "mcp__",
      "pull request",
      "PR",
      "linear",
      "@fixer",
    ]) {
      expect({ leak, found: text.includes(leak) }).toEqual({
        leak,
        found: false,
      });
    }
  }
});

test("an undoable step says so and isn't styled as dangerous", () => {
  const plain = describeApproval({
    question: "I'm about to rename the 40 photos in Holiday 2026.",
    detail: "",
    canUndo: true,
  });
  expect(plain.destructive).toBe(false);
  expect(plain.facts).toEqual([
    { icon: "undo", label: "Afterwards", items: ["you can undo it"] },
  ]);
});

test("an ask without a sentence falls back to a safe plain line", () => {
  const plain = describeApproval({
    question: "",
    detail: "",
    purpose: { kind: "mcp_write", tool: "mcp__github__merge_pull_request" },
  } as ApprovalSource);
  expect(plain.headline).toBe(
    "An agent wants to go ahead with a step that needs your OK."
  );
  expect(plain.yes).toBe("Yes, go ahead");
  expect(visibleText(plain)).not.toContain("mcp__");
});

test("a free-form question keeps the agent's words", () => {
  const plain = describeApproval({
    question: "Buy $48 of candle wax from the usual supplier?",
    detail: "We are out of stock for the spring order.",
  });
  expect(plain.headline).toBe("Buy $48 of candle wax from the usual supplier?");
  expect(plain.sentence).toBe("We are out of stock for the spring order.");
  expect(plain.yes).toBe("Yes, go ahead");
  expect(plain.no).toBe("Not now");
});

test("inbox rows show the plain headline for approvals", () => {
  const source = workspace("roles_create", ROLE, {
    after: { team: "Marketing", ...ROLE },
  });
  expect(
    inboxTitle({
      title: "Create role Poster Designer on Marketing's team?",
      detail: {
        kind: "approval",
        question: "Create role Poster Designer on Marketing's team?",
        detail: "",
        purpose: source.purpose,
        rawChange: source.change,
      },
    } as never)
  ).toBe("Add a Poster Designer to your Marketing team?");
  expect(inboxTitle({ title: "HND-4 needs your input", detail: null })).toBe(
    "HND-4 needs your input"
  );
});
