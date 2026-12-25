import { beforeEach, describe, expect, mock, test } from "bun:test";
import { ConvexError } from "convex/values";
import { FakeDb } from "./fake-db";

// The Skills marketplace (skills.ts, skillModel.ts, skillTables.ts): parsing
// what skills.sh sends, installing a skill on roles and orchestrators with
// `agent:manage`, what a session and the orchestrator get, and cleanup.
// Handlers run against an in-memory db with the workspace guards stubbed
// (as in team.test.ts).

interface Viewer {
  organizationId: string;
  permissions: Record<string, string[]>;
  userId: string;
}

const ORG = "org_1";
const ADMIN: Viewer = {
  userId: "user_admin",
  organizationId: ORG,
  permissions: { agent: ["manage"] },
};
const MEMBER: Viewer = {
  userId: "user_member",
  organizationId: ORG,
  permissions: { thread: ["create"] },
};
const OUTSIDER: Viewer = {
  userId: "user_outsider",
  organizationId: "org_2",
  permissions: { agent: ["manage"] },
};

let viewer: Viewer | null = ADMIN;

const active = () =>
  viewer
    ? {
        userId: viewer.userId,
        access: { organization: { id: viewer.organizationId } },
        permissions: viewer.permissions,
        isFallback: false,
      }
    : null;

mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    return Promise.resolve(current);
  },
  requirePermission: (_ctx: unknown, wanted: Record<string, string[]>) => {
    const current = active();
    if (!current) {
      throw new ConvexError("No active workspace.");
    }
    const allowed = Object.entries(wanted).every(([resource, actions]) =>
      actions.every((item) => current.permissions[resource]?.includes(item))
    );
    if (!allowed) {
      throw new ConvexError("You don't have permission to do that.");
    }
    return Promise.resolve(current);
  },
}));

const skills = await import("../convex/skills");
const agentRoles = await import("../convex/agentRoles");
const model = await import("../convex/skillModel");
const tables = await import("../convex/skillTables");
const { buildInstalledSkillsBlock } = await import(
  "../convex/orchestratorPrompt"
);
const { deleteWorkspaceTeam } = await import("../convex/teamCleanup");
const { seedFullTeam } = await import("./fixtures/full-team");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = async <T = unknown>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler(ctx, args)) as T;

let db: FakeDb;
let ctx: unknown;

const makeCtx = (fakeDb: FakeDb) => ({
  db: fakeDb,
  scheduler: { runAfter: () => Promise.resolve("job") },
  runQuery: () => Promise.resolve({ role: "member" }),
  // rate limiter component: always allow.
  runMutation: () => Promise.resolve({ ok: true, retryAfter: 0 }),
});

const errorOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) {
      const data = error.data as { code?: string; message?: string } | string;
      return typeof data === "string" ? data : (data.code ?? "unknown");
    }
    throw error;
  }
  throw new Error("expected an error");
};

const SKILL_MD = `---
name: frontend-design
description: >
  Create distinctive, production-grade
  frontend interfaces.
license: MIT
---

# Frontend design

Pick a bold direction.
`;

const download = {
  source: "anthropics/skills",
  slug: "frontend-design",
  dirName: "frontend-design",
  description: "Create distinctive, production-grade frontend interfaces.",
  hash: "abc",
  files: [
    { path: "SKILL.md", contents: SKILL_MD },
    { path: "LICENSE.txt", contents: "MIT" },
  ],
  totalBytes: SKILL_MD.length + 3,
};

const SKILL_ID = "anthropics/skills/frontend-design";

const role = (slug: string) => {
  const row = db
    .rows("agentRoles")
    .find((item) => item.slug === slug && item.organizationId === ORG);
  if (!row) {
    throw new Error(`no role ${slug}`);
  }
  return row as { _id: string };
};
const lead = () =>
  db
    .rows("orchestrators")
    .find((item) => item.isLead && item.organizationId === ORG) as {
    _id: string;
  };

const setTargets = (
  targets: { id: string; kind: string }[],
  withFiles = true
) =>
  run<{ added: number; removed: number }>(skills.storeTargets, {
    skillId: SKILL_ID,
    name: "frontend-design",
    installs: 1_294_184,
    targets,
    ...(withFiles ? { download } : {}),
  });

beforeEach(async () => {
  db = new FakeDb();
  ctx = makeCtx(db);
  viewer = ADMIN;
  await seedFullTeam(ctx as never, ORG, ADMIN.userId);
});

describe("skills.sh responses", () => {
  test("search keeps GitHub skills, deduped, with their installs", () => {
    const skillsList = model.parseSearchResponse({
      query: "design",
      skills: [
        {
          id: SKILL_ID,
          source: "anthropics/skills",
          skillId: "frontend-design",
          name: "frontend-design",
          installs: 1_294_184,
        },
        { id: SKILL_ID, name: "dupe", installs: 1 },
        { id: "smithery.ai/frontend-design", name: "well-known", installs: 9 },
        { id: "../../etc/passwd", installs: 1 },
        { id: "a/b/c", name: "", installs: "many" },
      ],
    });
    expect(skillsList).toEqual([
      {
        id: SKILL_ID,
        source: "anthropics/skills",
        slug: "frontend-design",
        name: "frontend-design",
        installs: 1_294_184,
      },
      { id: "a/b/c", source: "a/b", slug: "c", name: "c", installs: 0 },
    ]);
    expect(() => model.parseSearchResponse({ error: "x" })).toThrow();
  });

  test("categories merge searches, most installed first, without forks", () => {
    const skill = (id: string, installs: number) => ({
      id,
      source: "o/r",
      slug: id,
      name: id,
      installs,
    });
    expect(
      model
        .mergeCatalog(
          [
            [skill("a", 10), skill("b", 500)],
            [skill("b", 500), skill("c", 900)],
          ],
          100
        )
        .map((item) => item.id)
    ).toEqual(["c", "b"]);
  });

  test("SKILL.md front matter: block scalars, quotes, folder name", () => {
    expect(model.parseSkillMeta(SKILL_MD)).toEqual({
      name: "frontend-design",
      description: "Create distinctive, production-grade frontend interfaces.",
    });
    expect(
      model.parseSkillMeta(
        "---\nname: \"React: Components\"\ndescription: 'Hi'\n---\n"
      )
    ).toEqual({ name: "React: Components", description: "Hi" });
    expect(
      model.skillDirName({ name: "React: Components", description: "" }, "x")
    ).toBe("react-components");
    expect(model.skillDirName({ name: "", description: "" }, "PDF")).toBe(
      "pdf"
    );
    expect(model.skillBody(SKILL_MD)).toStartWith("# Frontend design");
    expect(model.uniqueDirNames(["pdf", "pdf", "docx", "pdf"])).toEqual([
      "pdf",
      "pdf-2",
      "docx",
      "pdf-3",
    ]);
  });

  test("a download becomes a folder: plain paths only, SKILL.md first, size capped", () => {
    const parsed = model.parseDownloadResponse(
      {
        hash: "h",
        files: [
          { path: "rules/a.md", contents: "a" },
          { path: "../escape.md", contents: "x" },
          { path: ".env", contents: "SECRET=1" },
          { path: "/etc/passwd", contents: "x" },
          { path: "SKILL.md", contents: SKILL_MD },
        ],
      },
      "frontend-design"
    );
    expect(parsed.files.map((file) => file.path)).toEqual([
      "SKILL.md",
      "rules/a.md",
    ]);
    expect(parsed.dirName).toBe("frontend-design");
    expect(() =>
      model.parseDownloadResponse(
        { files: [{ path: "a.md", contents: "" }] },
        "x"
      )
    ).toThrow("no SKILL.md");
    expect(() =>
      model.parseDownloadResponse(
        {
          files: [
            { path: "SKILL.md", contents: SKILL_MD },
            { path: "big.md", contents: "x".repeat(model.MAX_SKILL_BYTES) },
          ],
        },
        "x"
      )
    ).toThrow("too large");
  });

  test("card descriptions come from a download's SKILL.md front matter", () => {
    expect(
      model.descriptionFromDownload({
        files: [
          { path: "./SKILL.md", contents: SKILL_MD },
          { path: "README.md", contents: "x" },
        ],
      })
    ).toBe("Create distinctive, production-grade frontend interfaces.");
    expect(model.descriptionFromDownload({ files: [] })).toBe("");
    expect(model.descriptionFromDownload({ nope: true })).toBe("");
    expect(
      model.descriptionFromDownload({
        files: [{ path: "SKILL.md", contents: "# No front matter" }],
      })
    ).toBe("");
  });

  test("described cards are cached for a day, then fetched again", async () => {
    await run(skills.storeDescriptions, {
      described: [
        { skillId: SKILL_ID, description: "Frontend." },
        { skillId: "a/b/blank", description: "" },
      ],
    });
    const now = Date.now();
    const fresh = await run<{ description: string; skillId: string }[]>(
      skills.cachedDescriptions,
      { skillIds: [SKILL_ID, "a/b/blank", "a/b/unknown"], now }
    );
    expect(fresh).toEqual([
      { skillId: SKILL_ID, description: "Frontend." },
      { skillId: "a/b/blank", description: "" },
    ]);
    const later = await run<unknown[]>(skills.cachedDescriptions, {
      skillIds: [SKILL_ID],
      now: now + model.DESCRIPTION_TTL_MS + 1,
    });
    expect(later).toEqual([]);
    // Storing again updates the row instead of adding one.
    await run(skills.storeDescriptions, {
      described: [{ skillId: SKILL_ID, description: "Frontend v2." }],
    });
    expect(db.rows("skillDescriptionCache")).toHaveLength(2);
  });

  test("errors: no network is offline, a failing skills.sh is not", async () => {
    const realFetch = globalThis.fetch;
    const codeOf = async () => {
      try {
        await skills.fetchJson("http://127.0.0.1:9/api/search?q=pdf");
        return "ok";
      } catch (error) {
        return error instanceof ConvexError
          ? (error.data as { code: string }).code
          : "other";
      }
    };
    try {
      globalThis.fetch = (() =>
        Promise.resolve(
          new Response("oops", { status: 500 })
        )) as unknown as typeof fetch;
      expect(await codeOf()).toBe("unavailable");
      globalThis.fetch = (() =>
        Promise.reject(
          new TypeError("network down")
        )) as unknown as typeof fetch;
      expect(await codeOf()).toBe("offline");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("URLs: the configured base, encoded ids", () => {
    expect(model.skillsBaseUrl(undefined)).toBe("https://skills.sh");
    expect(model.skillsBaseUrl(" http://127.0.0.1:9/ ")).toBe(
      "http://127.0.0.1:9"
    );
    expect(model.downloadUrl("https://skills.sh", SKILL_ID)).toBe(
      "https://skills.sh/api/download/anthropics/skills/frontend-design"
    );
    expect(model.searchUrl("https://skills.sh", "react native", 30)).toBe(
      "https://skills.sh/api/search?q=react+native&limit=30"
    );
  });
});

describe("install and uninstall", () => {
  test("a manager adds a skill to roles and the orchestrator, and every member sees it", async () => {
    const fixer = role("fixer");
    const reviewer = role("reviewer");
    expect(
      await setTargets([
        { kind: "role", id: fixer._id },
        { kind: "role", id: reviewer._id },
        { kind: "orchestrator", id: lead()._id },
      ])
    ).toEqual({ added: 3, removed: 0 });
    viewer = MEMBER;
    const list = await run<
      { dirName: string; targets: { id: string; kind: string }[] }[]
    >(skills.installed);
    expect(list).toHaveLength(1);
    expect(list[0]?.dirName).toBe("frontend-design");
    expect(
      list[0]?.targets.map((target) => `${target.kind}:${target.id}`).sort()
    ).toEqual(
      [
        `role:${fixer._id}`,
        `role:${reviewer._id}`,
        `orchestrator:${lead()._id}`,
      ].sort()
    );
  });

  test("setting the targets again replaces them; none left deletes the package", async () => {
    const fixer = role("fixer");
    const reviewer = role("reviewer");
    await setTargets([{ kind: "role", id: fixer._id }]);
    // Already stored: no files needed.
    expect(
      await setTargets([{ kind: "role", id: reviewer._id }], false)
    ).toEqual({ added: 1, removed: 1 });
    expect(db.rows("skillInstalls")).toHaveLength(1);
    expect(await setTargets([], false)).toEqual({ added: 0, removed: 1 });
    expect(db.rows("skillPackages")).toHaveLength(0);
  });

  test("members without agent:manage can't install or remove", async () => {
    await setTargets([{ kind: "role", id: role("fixer")._id }]);
    viewer = MEMBER;
    expect(
      await errorOf(setTargets([{ kind: "role", id: role("reviewer")._id }]))
    ).toBe("You don't have permission to do that.");
    const installId = db.rows("skillInstalls")[0]?._id;
    expect(await errorOf(run(skills.uninstall, { installId }))).toBe(
      "You don't have permission to do that."
    );
  });

  test("another workspace's roles and installs are out of reach", async () => {
    await setTargets([{ kind: "role", id: role("fixer")._id }]);
    const installId = db.rows("skillInstalls")[0]?._id;
    viewer = OUTSIDER;
    expect(await errorOf(run(skills.uninstall, { installId }))).toBe(
      "not_found"
    );
    expect(
      await errorOf(setTargets([{ kind: "role", id: role("reviewer")._id }]))
    ).toBe("not_found");
    expect(await run(skills.installed)).toEqual([]);
  });

  test("uninstalling the last copy deletes the package", async () => {
    await setTargets([{ kind: "role", id: role("fixer")._id }]);
    const installId = db.rows("skillInstalls")[0]?._id;
    await run(skills.uninstall, { installId });
    expect(db.rows("skillInstalls")).toHaveLength(0);
    expect(db.rows("skillPackages")).toHaveLength(0);
  });

  test("a new skill needs its files, and an agent has at most 20 skills", async () => {
    expect(
      await errorOf(
        setTargets([{ kind: "role", id: role("fixer")._id }], false)
      )
    ).toBe("invalid");
    const fixer = role("fixer");
    for (let index = 0; index < model.MAX_SKILLS_PER_TARGET; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: sequential installs.
      await run(skills.storeTargets, {
        skillId: `o/r/s${index}`,
        name: `s${index}`,
        installs: 1,
        targets: [{ kind: "role", id: fixer._id }],
        download: { ...download, dirName: `s${index}` },
      });
    }
    expect(await errorOf(setTargets([{ kind: "role", id: fixer._id }]))).toBe(
      "limit"
    );
  });
});

describe("what agents get", () => {
  test("a session gets its role's skills as folders; the prompt names them", async () => {
    const fixer = role("fixer");
    await setTargets([{ kind: "role", id: fixer._id }]);
    const forRole = await tables.skillsForRole(
      ctx as never,
      fixer._id as never
    );
    expect(forRole).toEqual([
      {
        name: "frontend-design",
        description: download.description,
        files: [
          { path: "SKILL.md", content: SKILL_MD },
          { path: "LICENSE.txt", content: "MIT" },
        ],
      },
    ]);
    expect(
      await tables.skillsForRole(ctx as never, role("reviewer")._id as never)
    ).toEqual([]);
    expect(model.skillsPromptLine("claude-code", forRole)).toContain(
      "~/.claude/skills/<name>/SKILL.md"
    );
    expect(model.skillsPromptLine("codex", forRole)).toContain(
      "~/.agents/skills"
    );
    expect(model.skillsPromptLine("codex", [])).toBe("");
  });

  test("the orchestrator's prompt lists its skills; skill_use finds them by name", async () => {
    await setTargets([{ kind: "orchestrator", id: lead()._id }]);
    const index = await tables.orchestratorSkillIndex(
      ctx as never,
      lead()._id as never
    );
    expect(buildInstalledSkillsBlock(index)).toContain(
      "- frontend-design: Create distinctive"
    );
    expect(buildInstalledSkillsBlock([])).toBe("");
    const found = await tables.orchestratorSkill(
      ctx as never,
      lead()._id as never,
      "Frontend-Design"
    );
    expect(found?.skillId).toBe(SKILL_ID);
  });
});

describe("cleanup", () => {
  test("archiving a role drops its skills", async () => {
    const fixer = role("fixer");
    await setTargets([{ kind: "role", id: fixer._id }]);
    await run(agentRoles.archive, { id: fixer._id });
    expect(db.rows("skillInstalls")).toHaveLength(0);
    expect(db.rows("skillPackages")).toHaveLength(0);
  });

  test("deleting the workspace deletes its skills", async () => {
    await setTargets([{ kind: "orchestrator", id: lead()._id }]);
    await deleteWorkspaceTeam(ctx as never, ORG);
    expect(db.rows("skillInstalls")).toHaveLength(0);
    expect(db.rows("skillPackages")).toHaveLength(0);
  });
});
