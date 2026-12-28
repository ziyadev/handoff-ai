import { describe, expect, test } from "bun:test";
import { parsePeek } from "../src/lib/peek.ts";
import {
  fromOrchestratorsSearch,
  fromRolesSearch,
} from "../src/lib/team-redirects.ts";

// The old Settings links (Agent roles, Orchestrators) land on the Team page
// with the same thing open.

describe("old agent role links", () => {
  test("a role opens its peek", () => {
    const search = fromRolesSearch({ role: "fixer" });
    expect(search).toEqual({ peek: "role:fixer" });
    expect(parsePeek(search.peek)).toEqual({ kind: "role", slug: "fixer" });
  });

  test("a new role opens New agent on its team", () => {
    expect(fromRolesSearch({ role: "new", owner: "appsec" })).toEqual({
      new: "agent",
      team: "appsec",
    });
  });

  test("no role is the plain Team page", () => {
    expect(fromRolesSearch({})).toEqual({});
  });
});

describe("old orchestrator links", () => {
  test("?new=true opens New team", () => {
    expect(fromOrchestratorsSearch({ new: true })).toEqual({ new: "team" });
  });

  test("otherwise the plain Team page", () => {
    expect(fromOrchestratorsSearch({})).toEqual({});
  });
});
