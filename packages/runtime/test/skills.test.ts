import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { join, win32 } from "node:path";
import { parseRunStart } from "../src/run-spec.ts";
import type { RunSkill } from "../src/skills.ts";
import {
  MANIFEST_FILE,
  MAX_RUN_SKILLS,
  parseRunSkills,
  skillsRootFor,
  skillsWriteCommand,
  skillsWriteInput,
} from "../src/skills.ts";

const skill = (name: string, extra: RunSkill["files"] = []): RunSkill => ({
  name,
  files: [
    {
      path: "SKILL.md",
      content: `---\nname: ${name}\ndescription: Does ${name}.\n---\n# ${name}\n`,
    },
    ...extra,
  ],
});

const startBody = (skills: unknown): Record<string, unknown> => ({
  organizationId: "org_1",
  userId: "user-1",
  sessionId: "sess1",
  harnessId: "claude-code",
  repo: {
    fullName: "octocat/Hello-World",
    cloneUrl: "https://github.com/octocat/Hello-World.git",
    branch: "master",
    workBranch: "handoff/hnd-1-fixer",
  },
  gitToken: "",
  env: {},
  prompt: "Fix the bug",
  skills,
});

describe("skills validation", () => {
  test("absent means none; a valid list passes through", () => {
    expect(parseRunSkills(undefined)).toEqual({ ok: true, value: [] });
    const list = [
      skill("frontend-design", [{ path: "rules/a.md", content: "a" }]),
    ];
    expect(parseRunSkills(list)).toEqual({ ok: true, value: list });
  });

  test.each([
    ["not a list", { name: "x" }],
    ["bad name", [skill("Front End")]],
    ["dot-dot name", [skill("..")]],
    ["duplicate", [skill("a"), skill("a")]],
    [
      "no SKILL.md",
      [{ name: "a", files: [{ path: "README.md", content: "" }] }],
    ],
    ["escaping path", [skill("a", [{ path: "../x.md", content: "" }])]],
    ["absolute path", [skill("a", [{ path: "/etc/passwd", content: "" }])]],
    ["drive path", [skill("a", [{ path: "C:/x.md", content: "" }])]],
    ["backslash path", [skill("a", [{ path: "rules\\..\\x", content: "" }])]],
    ["hidden file", [skill("a", [{ path: ".env", content: "" }])]],
    [
      "too large",
      [skill("a", [{ path: "big.md", content: "x".repeat(1_000_000) }])],
    ],
    [
      "too many",
      Array.from({ length: MAX_RUN_SKILLS + 1 }, (_, index) =>
        skill(`s${index}`)
      ),
    ],
  ])("refuses %s", (_label, value) => {
    expect(parseRunSkills(value).ok).toBe(false);
  });

  test("/run/start carries them, and refuses bad ones", () => {
    const ok = parseRunStart(startBody([skill("pdf")]));
    expect(ok.ok && ok.value.skills?.map((item) => item.name)).toEqual(["pdf"]);
    const none = parseRunStart(startBody(undefined));
    expect(none.ok && none.value.skills).toBeUndefined();
    expect(parseRunStart(startBody([skill("Bad Name")])).ok).toBe(false);
  });
});

describe("where each harness looks", () => {
  test("Claude Code reads ~/.claude/skills, the others ~/.agents/skills", () => {
    expect(skillsRootFor("claude-code")).toBe(".claude/skills");
    expect(skillsRootFor("codex")).toBe(".agents/skills");
    expect(skillsRootFor("github-copilot")).toBe(".agents/skills");
    expect(skillsRootFor("cursor")).toBe(".agents/skills");
  });
});

/** The write script with `/home/agent` moved to `home` (like the host container). */
const scriptFor = (home: string): string =>
  (skillsWriteCommand()[2] ?? "").replaceAll('"/home/agent', `"${home}`);

const runScript = (
  script: string,
  modules: Record<string, unknown>
): string | undefined => {
  try {
    new Function("require", script)((name: string) =>
      name === "node:fs" ? modules.fs : modules.path
    );
  } catch (error) {
    return (error as Error).message;
  }
};

/** Real files under a temp "home"; fd 0 answers with `stdin`. */
const writeForReal = (home: string, stdin: string): string | undefined =>
  runScript(scriptFor(home), {
    fs: {
      ...fs,
      readFileSync: (file: unknown, encoding?: BufferEncoding) =>
        file === 0 ? stdin : fs.readFileSync(file as string, encoding),
    },
    path,
  });

describe("skills write (POSIX)", () => {
  test("writes each skill's folder and replaces only what Handoff wrote", () => {
    const home = mkdtempSync(join(tmpdir(), "skills-home-"));
    const first = skillsWriteInput("claude-code", [
      skill("pdf", [{ path: "scripts/fill.py", content: "print(1)" }]),
      skill("seo-audit"),
    ]);
    expect(writeForReal(home, first)).toBeUndefined();
    const root = join(home, ".claude", "skills");
    expect(readFileSync(join(root, "pdf", "SKILL.md"), "utf8")).toContain(
      "name: pdf"
    );
    expect(readFileSync(join(root, "pdf", "scripts", "fill.py"), "utf8")).toBe(
      "print(1)"
    );
    // A skill the person put there themselves stays.
    fs.mkdirSync(join(root, "mine"), { recursive: true });
    writeFileSync(join(root, "mine", "SKILL.md"), "mine");
    const second = skillsWriteInput("claude-code", [skill("pdf")]);
    expect(writeForReal(home, second)).toBeUndefined();
    expect(fs.existsSync(join(root, "seo-audit"))).toBe(false);
    expect(fs.existsSync(join(root, "pdf", "scripts", "fill.py"))).toBe(false);
    expect(fs.existsSync(join(root, "mine", "SKILL.md"))).toBe(true);
    expect(JSON.parse(readFileSync(join(root, MANIFEST_FILE), "utf8"))).toEqual(
      ["pdf"]
    );
  });

  test("codex skills go to ~/.agents/skills", () => {
    const home = mkdtempSync(join(tmpdir(), "skills-home-"));
    const input = skillsWriteInput("codex", [skill("pdf")]);
    expect(writeForReal(home, input)).toBeUndefined();
    expect(
      fs.existsSync(join(home, ".agents", "skills", "pdf", "SKILL.md"))
    ).toBe(true);
  });

  test("refuses to write outside the home or into the work tree", () => {
    const home = mkdtempSync(join(tmpdir(), "skills-home-"));
    const outside = JSON.stringify({
      root: ".claude/skills",
      skills: [{ name: "a", files: [{ path: "../../../x", content: "" }] }],
    });
    expect(writeForReal(home, outside)).toStartWith("refusing to write");
    const work = JSON.stringify({ root: "work/skills", skills: [] });
    expect(writeForReal(home, work)).toStartWith("refusing to write");
  });
});

describe("skills write on a Windows host", () => {
  const sandbox = "D:/a/_temp/sandboxes/TaskRunner-s1/home/agent";
  const fakeWindows = (stdin: string) => {
    const written = new Map<string, string>();
    const removed: string[] = [];
    const error = runScript(scriptFor(sandbox), {
      fs: {
        readFileSync: (file: unknown) => {
          if (file === 0) {
            return stdin;
          }
          throw new Error("ENOENT");
        },
        rmSync: (file: string) => removed.push(file),
        mkdirSync: () => undefined,
        writeFileSync: (file: string, content: string) => {
          written.set(file, content);
        },
      },
      path: win32,
    });
    return { error, removed, written };
  };

  test("writes into the sandbox's home, not the drive root", () => {
    const run = fakeWindows(
      skillsWriteInput("claude-code", [
        skill("pdf", [{ path: "rules/a.md", content: "a" }]),
      ])
    );
    expect(run.error).toBeUndefined();
    const base =
      "D:\\a\\_temp\\sandboxes\\TaskRunner-s1\\home\\agent\\.claude\\skills";
    expect([...run.written.keys()]).toEqual([
      `${base}\\pdf\\SKILL.md`,
      `${base}\\pdf\\rules\\a.md`,
      `${base}\\${MANIFEST_FILE}`,
    ]);
    expect(run.removed).toEqual([`${base}\\pdf`]);
  });

  test("still refuses a drive path or an escape", () => {
    for (const file of ["C:/x.md", "..\\..\\x.md"]) {
      const run = fakeWindows(
        JSON.stringify({
          root: ".claude/skills",
          skills: [{ name: "a", files: [{ path: file, content: "" }] }],
        })
      );
      expect(run.error).toStartWith("refusing to write");
    }
  });
});
