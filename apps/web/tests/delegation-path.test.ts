import { describe, expect, test } from "bun:test";
import { deepTrails, delegationPath } from "#/lib/delegation-path.ts";
import type { AgentParticipant } from "#/lib/thread-types.ts";

const agent = (
  id: string,
  extra: Partial<AgentParticipant> = {}
): AgentParticipant => ({
  id,
  handle: id,
  name: id,
  kind: "orchestrator",
  cost: 0,
  lastActive: "now",
  model: "m",
  orchestratorId: id,
  role: "",
  status: "done",
  ...extra,
});

const shop = [
  agent("manager", { leadsThread: true, name: "Riyadh Shop Manager" }),
  agent("marketing", { delegatedById: "manager", name: "Marketing" }),
  agent("posters", { delegatedById: "marketing", name: "Posters" }),
  agent("designer", {
    kind: "worker",
    orchestratorId: "posters",
    name: "Poster Designer",
    status: "working",
  }),
  agent("website", { delegatedById: "manager", name: "Website" }),
];

describe("delegation breadcrumbs", () => {
  test("a worker three levels down reads manager → department → team → worker", () => {
    const designer = shop[3] as AgentParticipant;
    expect(delegationPath(shop, designer).map((item) => item.name)).toEqual([
      "Riyadh Shop Manager",
      "Marketing",
      "Posters",
      "Poster Designer",
    ]);
  });

  test("only the deepest branches show, busiest first; a flat thread shows none", () => {
    const trails = deepTrails(shop);
    expect(trails).toHaveLength(1);
    expect(trails[0]?.at(-1)?.id).toBe("designer");
    const flat = [
      agent("handoff", { isLead: true }),
      agent("qa", { delegatedById: "handoff" }),
      agent("fixer", { kind: "worker", orchestratorId: "handoff" }),
    ];
    expect(deepTrails(flat)).toEqual([]);
  });

  test("a delegation loop in bad data doesn't hang", () => {
    const loop = [
      agent("a", { delegatedById: "b" }),
      agent("b", { delegatedById: "a" }),
    ];
    expect(delegationPath(loop, loop[0] as AgentParticipant)).toHaveLength(2);
  });
});
