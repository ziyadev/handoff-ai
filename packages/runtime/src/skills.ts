/**
 * Agent Skills for harness turns (pure; tests import it).
 *
 * Convex sends the role's installed skills (from the skills.sh marketplace)
 * on `/run/start`: each is a folder with a `SKILL.md` and its supporting
 * files. Before every turn the session writes them where the harness looks
 * for user-level skills, inside the agent's home (never the work tree):
 *
 * - Claude Code: `~/.claude/skills/<name>/SKILL.md`
 * - Codex, GitHub Copilot CLI, Cursor, Antigravity CLI, Gemini CLI:
 *   `~/.agents/skills/<name>/SKILL.md` (their global skills folder, as the
 *   `skills` CLI from skills.sh installs them; Antigravity and Gemini CLI
 *   read it next to their own `~/.gemini/...` skills folders).
 *
 * A manifest (`.handoff-skills.json`) next to them lists what Handoff wrote,
 * so a skill removed from the role is removed from the home too, and skills
 * Handoff didn't write are left alone.
 */
import type { Parsed } from "./repo-prep-spec.ts";
import { AGENT_HOME, WORKDIR } from "./repo-prep-spec.ts";
import type { RunHarnessId } from "./types.ts";

export interface RunSkillFile {
  content: string;
  /** Relative to the skill's folder (`SKILL.md`, `rules/a.md`). */
  path: string;
}

export interface RunSkill {
  files: RunSkillFile[];
  /** The skill's folder name (`frontend-design`). */
  name: string;
}

export const MAX_RUN_SKILLS = 20;
const MAX_SKILL_FILES = 300;
/** One skill's files, in total (a Convex document holds at most 1 MiB). */
export const MAX_SKILL_BYTES = 900_000;
/** Every skill of a session together. */
export const MAX_RUN_SKILLS_BYTES = 8_000_000;
const MAX_PATH_LENGTH = 200;

export const SKILL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const PATH_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._+@()-]{0,99}$/u;
export const MANIFEST_FILE = ".handoff-skills.json";

/** The skills folder of a harness, relative to the agent's home. */
export const skillsRootFor = (harnessId: RunHarnessId): string =>
  harnessId === "claude-code" ? ".claude/skills" : ".agents/skills";

const fail = <T>(message: string): Parsed<T> => ({ ok: false, message });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A relative path of plain segments: no `..`, no absolute or drive paths. */
export const isSkillFilePath = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_PATH_LENGTH &&
  value.split("/").every((segment) => PATH_SEGMENT.test(segment)) &&
  !value.split("/").some((segment) => segment === "." || segment === "..");

const parseFiles = (value: unknown): Parsed<RunSkillFile[]> => {
  if (!Array.isArray(value) || value.length === 0) {
    return fail("A skill needs files.");
  }
  if (value.length > MAX_SKILL_FILES) {
    return fail(`A skill may have up to ${MAX_SKILL_FILES} files.`);
  }
  const files: RunSkillFile[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const entry of value) {
    if (
      !(
        isRecord(entry) &&
        isSkillFilePath(entry.path) &&
        typeof entry.content === "string"
      )
    ) {
      return fail("Invalid skill file.");
    }
    if (seen.has(entry.path.toLowerCase())) {
      return fail(`Duplicate skill file ${entry.path}.`);
    }
    seen.add(entry.path.toLowerCase());
    bytes += entry.content.length + entry.path.length;
    files.push({ path: entry.path, content: entry.content });
  }
  if (bytes > MAX_SKILL_BYTES) {
    return fail("A skill is too large.");
  }
  if (!files.some((file) => file.path === "SKILL.md")) {
    return fail("A skill needs a SKILL.md.");
  }
  return { ok: true, value: files };
};

/** Validates `/run/start` `skills` (absent = none). */
export const parseRunSkills = (value: unknown): Parsed<RunSkill[]> => {
  if (value === undefined) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return fail("skills must be a list.");
  }
  if (value.length > MAX_RUN_SKILLS) {
    return fail(`A session may have up to ${MAX_RUN_SKILLS} skills.`);
  }
  const skills: RunSkill[] = [];
  const names = new Set<string>();
  let bytes = 0;
  for (const entry of value) {
    if (!(isRecord(entry) && typeof entry.name === "string")) {
      return fail("Invalid skill.");
    }
    if (!SKILL_NAME.test(entry.name) || names.has(entry.name)) {
      return fail(`Invalid or duplicate skill name ${entry.name}.`);
    }
    const files = parseFiles(entry.files);
    if (!files.ok) {
      return files;
    }
    for (const file of files.value) {
      bytes += file.content.length + file.path.length;
    }
    names.add(entry.name);
    skills.push({ name: entry.name, files: files.value });
  }
  if (bytes > MAX_RUN_SKILLS_BYTES) {
    return fail("The session's skills are too large.");
  }
  return { ok: true, value: skills };
};

/** The stdin of `skillsWriteCommand` (paths relative to the agent's home). */
export const skillsWriteInput = (
  harnessId: RunHarnessId,
  skills: readonly RunSkill[]
): string =>
  JSON.stringify({
    root: skillsRootFor(harnessId),
    skills: skills.map((skill) => ({
      name: skill.name,
      files: skill.files.map((file) => ({
        path: file.path,
        content: file.content,
      })),
    })),
  });

/**
 * Node script (stdin: `{ root, skills }`): removes the skills it wrote last
 * time (its manifest) that aren't in this list, rewrites each listed skill's
 * folder, and records the manifest. Paths are relative to the agent's home
 * (stdin isn't rewritten like argv on the desktop app's host container) and
 * must stay inside it and outside the work tree, compared with
 * `path.relative` so Windows separators and drive letters don't matter.
 */
const WRITE_SCRIPT = `
const fs = require("node:fs");
const path = require("node:path");
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const home = path.resolve(${JSON.stringify(`${AGENT_HOME}/`)});
const work = path.resolve(${JSON.stringify(`${WORKDIR}/`)});
const NAME = ${SKILL_NAME.toString()};
const inside = (dir, file) => {
  const rel = path.relative(dir, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
};
const checked = (base, file) => {
  const resolved = path.resolve(base, file);
  const inWork = path.relative(work, resolved) === "" || inside(work, resolved);
  if (!inside(home, resolved) || !inside(base === home ? home : base, resolved) || inWork) {
    throw new Error("refusing to write " + resolved);
  }
  return resolved;
};
const root = checked(home, input.root);
const manifest = path.join(root, ${JSON.stringify(MANIFEST_FILE)});
let previous = [];
try { previous = JSON.parse(fs.readFileSync(manifest, "utf8")); } catch {}
if (!Array.isArray(previous)) previous = [];
const names = input.skills.map((skill) => skill.name);
for (const name of [...previous, ...names]) {
  if (typeof name === "string" && NAME.test(name)) {
    fs.rmSync(checked(root, name), { recursive: true, force: true });
  }
}
for (const skill of input.skills) {
  if (!NAME.test(skill.name)) throw new Error("refusing skill " + skill.name);
  const dir = checked(root, skill.name);
  for (const file of skill.files) {
    const target = checked(dir, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, file.content, { mode: 0o600 });
  }
}
fs.mkdirSync(root, { recursive: true, mode: 0o700 });
fs.writeFileSync(manifest, JSON.stringify(names), { mode: 0o600 });
`;

/** Writes the turn's skills (content on stdin, never in argv). */
export const skillsWriteCommand = (): string[] => ["node", "-e", WRITE_SCRIPT];
