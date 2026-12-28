import { v } from "convex/values";

// Agent Skills from the skills.sh marketplace (docs/skills-marketplace.md).
// Handoff doesn't author skills: it lists the public skills.sh catalog and
// installs a skill's folder (SKILL.md + supporting files) onto agent roles
// and orchestrators. Pure pieces (validators, limits, response parsing,
// SKILL.md front matter) so the web app and tests import them.
//
// skills.sh endpoints used (public, no key; the same ones the `npx skills`
// CLI calls):
// - GET /api/search?q=<2+ chars>&limit=<n>
//   -> { skills: [{ id, source, skillId, name, installs }] }
// - GET /api/download/<owner>/<repo>/<slug>
//   -> { files: [{ path, contents }], hash }
// The documented /api/v1 API needs a Vercel OIDC token, so it isn't used.

export const DEFAULT_SKILLS_URL = "https://skills.sh";

/** Catalog searches are cached this long (skills.sh caches 30-60s itself). */
export const CATALOG_TTL_MS = 10 * 60_000;
/** Older cache rows are deleted when a search writes a fresh one. */
export const CATALOG_KEEP_MS = 24 * 60 * 60_000;
/** How long a card's description (from SKILL.md) is reused. */
export const DESCRIPTION_TTL_MS = 24 * 60 * 60_000;
/** Cards described per request (one page of results). */
export const MAX_DESCRIBE = 30;
export const SEARCH_LIMIT = 30;
export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 100;
/** Category lists hide near-zero-install forks (search shows everything). */
export const CATEGORY_MIN_INSTALLS = 100;

/** Skill packages a workspace may keep, and skills per role/orchestrator. */
export const MAX_PACKAGES = 200;
export const MAX_SKILLS_PER_TARGET = 20;
export const MAX_TARGETS = 50;
/** One skill's files in total (a Convex document holds at most 1 MiB). */
export const MAX_SKILL_BYTES = 900_000;
export const MAX_SKILL_FILES = 300;
const MAX_PATH_LENGTH = 200;
const MAX_DESCRIPTION = 1024;
const MAX_NAME = 64;

/** A skill's id on skills.sh: `<owner>/<repo>/<slug>` (GitHub sources). */
const SKILL_ID =
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const NAME_CHARS = /[^a-z0-9._-]+/gu;
const EDGE_DASHES = /^[-._]+|[-._]+$/gu;
const PATH_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._+@()-]{0,99}$/u;
const FRONT_MATTER = /^---\r?\n(?<body>[\s\S]*?)\r?\n---\r?\n?/u;
const KEY_LINE = /^(?<key>[A-Za-z_][\w-]*):\s*(?<value>.*)$/u;
const BLOCK_SCALAR = /^[>|][+-]?$/u;
const QUOTED = /^(?<quote>["'])(?<inner>[\s\S]*)\k<quote>$/u;
const INDENTED = /^\s+/u;
const WHITESPACE = /\s+/gu;
const TRAILING_SLASHES = /\/+$/u;
const NEWLINE = /\r?\n/u;
const DOT_SLASH = /^\.\//u;

export const isSkillId = (value: string): boolean =>
  SKILL_ID.test(value) && !value.split("/").includes("..");

/** The skills.sh base URL without trailing slashes. */
export const skillsBaseUrl = (configured: string | undefined): string =>
  configured?.trim().replace(TRAILING_SLASHES, "") || DEFAULT_SKILLS_URL;

// ---- Catalog ---------------------------------------------------------------------

export const catalogSkillValidator = v.object({
  /** `<owner>/<repo>/<slug>`. */
  id: v.string(),
  /** `<owner>/<repo>` (the GitHub repository). */
  source: v.string(),
  slug: v.string(),
  name: v.string(),
  installs: v.number(),
});
export type CatalogSkill = typeof catalogSkillValidator.type;

/** Browsing categories: each is a skills.sh search. */
export const SKILL_CATEGORIES = [
  {
    id: "popular",
    label: "Popular",
    queries: ["skill", "writing", "pdf"],
  },
  { id: "writing", label: "Writing", queries: ["writing", "copywriting"] },
  {
    id: "support",
    label: "Customer support",
    queries: ["customer support", "support"],
  },
  { id: "sales", label: "Sales", queries: ["sales", "crm"] },
  { id: "marketing", label: "Marketing", queries: ["marketing", "seo"] },
  { id: "research", label: "Research", queries: ["research"] },
  {
    id: "data",
    label: "Data & spreadsheets",
    queries: ["spreadsheet", "data analysis"],
  },
  {
    id: "documents",
    label: "Documents & slides",
    queries: ["pdf", "pptx", "docx"],
  },
  { id: "media", label: "Video & images", queries: ["video", "image"] },
  {
    id: "software",
    label: "Software",
    queries: ["frontend design", "testing"],
  },
] as const;
export type SkillCategoryId = (typeof SKILL_CATEGORIES)[number]["id"];

export const skillCategoryValidator = v.union(
  ...SKILL_CATEGORIES.map((category) => v.literal(category.id))
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * Skills of a `/api/search` response. Only GitHub sources
 * (`owner/repo/slug`) are kept: they're the ones `/api/download` serves.
 */
export const parseSearchResponse = (json: unknown): CatalogSkill[] => {
  if (!(isRecord(json) && Array.isArray(json.skills))) {
    throw new Error("skills.sh sent an unexpected search response.");
  }
  const seen = new Set<string>();
  const skills: CatalogSkill[] = [];
  for (const entry of json.skills) {
    if (!(isRecord(entry) && typeof entry.id === "string")) {
      continue;
    }
    const { id } = entry;
    if (!isSkillId(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const parts = id.split("/");
    const slug = parts.at(-1) ?? id;
    skills.push({
      id,
      source: parts.slice(0, 2).join("/"),
      slug,
      name: clip(
        typeof entry.name === "string" && entry.name.trim()
          ? entry.name.trim()
          : slug,
        MAX_NAME * 2
      ),
      installs:
        typeof entry.installs === "number" && Number.isFinite(entry.installs)
          ? Math.max(0, Math.round(entry.installs))
          : 0,
    });
  }
  return skills;
};

/** Several searches as one list: deduped, most installed first. */
export const mergeCatalog = (
  lists: readonly (readonly CatalogSkill[])[],
  minInstalls = 0
): CatalogSkill[] => {
  const byId = new Map<string, CatalogSkill>();
  for (const skill of lists.flat()) {
    if (skill.installs >= minInstalls && !byId.has(skill.id)) {
      byId.set(skill.id, skill);
    }
  }
  return [...byId.values()].sort((a, b) => b.installs - a.installs);
};

/** The cache key of a search. */
export const searchKey = (query: string): string =>
  `search:${query.trim().toLowerCase().replace(WHITESPACE, " ")}`;

export const searchUrl = (base: string, query: string, limit: number) =>
  `${base}/api/search?${new URLSearchParams({ q: query, limit: String(limit) })}`;

export const downloadUrl = (base: string, skillId: string): string =>
  `${base}/api/download/${skillId.split("/").map(encodeURIComponent).join("/")}`;

/** The skill's page on skills.sh. */
export const skillPageUrl = (skillId: string): string =>
  `${DEFAULT_SKILLS_URL}/${skillId}`;

// ---- Skill folders ---------------------------------------------------------------

export const skillFileValidator = v.object({
  path: v.string(),
  contents: v.string(),
});
export type SkillFile = typeof skillFileValidator.type;

export interface SkillMeta {
  description: string;
  /** The `name` front matter field, else empty. */
  name: string;
}

const unquote = (value: string): string => {
  const match = QUOTED.exec(value.trim());
  return (match?.groups?.inner ?? value).trim();
};

/**
 * `name` and `description` from SKILL.md's YAML front matter (single-line
 * values, quoted values and `>`/`|` block scalars; enough for SKILL.md).
 */
export const parseSkillMeta = (markdown: string): SkillMeta => {
  const body = FRONT_MATTER.exec(markdown)?.groups?.body ?? "";
  const lines = body.split(NEWLINE);
  const fields: Record<string, string | undefined> = {};
  for (let index = 0; index < lines.length; index += 1) {
    const match = KEY_LINE.exec(lines[index] ?? "");
    const key = match?.groups?.key;
    if (!key) {
      continue;
    }
    let value = match.groups?.value?.trim() ?? "";
    if (value === "" || BLOCK_SCALAR.test(value)) {
      const block: string[] = [];
      while (INDENTED.test(lines[index + 1] ?? "")) {
        index += 1;
        block.push((lines[index] ?? "").trim());
      }
      value = block.join(" ");
    }
    fields[key] = unquote(value);
  }
  return {
    name: clip(fields.name ?? "", MAX_NAME * 2),
    description: clip(
      (fields.description ?? "").replace(WHITESPACE, " "),
      MAX_DESCRIPTION
    ),
  };
};

/**
 * The SKILL.md description in a `/api/download` response: "" when it has
 * no SKILL.md or no description (a known blank, cached like any other).
 */
export const descriptionFromDownload = (json: unknown): string => {
  if (!(isRecord(json) && Array.isArray(json.files))) {
    return "";
  }
  const skillMd = json.files.find(
    (entry: unknown) =>
      isRecord(entry) &&
      typeof entry.contents === "string" &&
      typeof entry.path === "string" &&
      entry.path.replace(DOT_SLASH, "") === "SKILL.md"
  ) as { contents: string } | undefined;
  return skillMd ? parseSkillMeta(skillMd.contents).description : "";
};

/** SKILL.md without its front matter (what the detail sheet renders). */
export const skillBody = (markdown: string): string =>
  markdown.replace(FRONT_MATTER, "").trim();

/**
 * The skill's folder name in an agent's home: its front matter name, else
 * its slug, lowercased to `[a-z0-9._-]` (the runtime's SKILL_NAME).
 */
export const skillDirName = (meta: SkillMeta, slug: string): string => {
  const pick = (text: string) =>
    text
      .toLowerCase()
      .replace(NAME_CHARS, "-")
      .replace(EDGE_DASHES, "")
      .slice(0, MAX_NAME);
  return pick(meta.name) || pick(slug) || "skill";
};

const isSkillFilePath = (path: string): boolean =>
  path.length > 0 &&
  path.length <= MAX_PATH_LENGTH &&
  path
    .split("/")
    .every(
      (segment) =>
        PATH_SEGMENT.test(segment) && segment !== "." && segment !== ".."
    );

export interface SkillDownload {
  description: string;
  dirName: string;
  files: SkillFile[];
  hash: string | null;
  totalBytes: number;
}

/**
 * A `/api/download` response as an installable folder: plain relative
 * paths only (hidden files and anything else are skipped), a SKILL.md, and
 * within the size limits.
 */
export const parseDownloadResponse = (
  json: unknown,
  slug: string
): SkillDownload => {
  if (!(isRecord(json) && Array.isArray(json.files))) {
    throw new Error("skills.sh has no files for this skill yet.");
  }
  const files: SkillFile[] = [];
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const entry of json.files) {
    if (
      !(
        isRecord(entry) &&
        typeof entry.path === "string" &&
        typeof entry.contents === "string"
      )
    ) {
      continue;
    }
    const path = entry.path.replace(DOT_SLASH, "");
    if (!isSkillFilePath(path) || seen.has(path.toLowerCase())) {
      continue;
    }
    seen.add(path.toLowerCase());
    totalBytes += entry.contents.length + path.length;
    files.push({ path, contents: entry.contents });
  }
  const skillMd = files.find((file) => file.path === "SKILL.md");
  if (!skillMd) {
    throw new Error("This skill has no SKILL.md.");
  }
  if (files.length > MAX_SKILL_FILES || totalBytes > MAX_SKILL_BYTES) {
    throw new Error(
      `This skill is too large to install (${Math.ceil(totalBytes / 1000)} KB, ${files.length} files).`
    );
  }
  const meta = parseSkillMeta(skillMd.contents);
  // SKILL.md first, then the rest by path.
  files.sort((a, b) => {
    if (a.path === "SKILL.md") {
      return -1;
    }
    if (b.path === "SKILL.md") {
      return 1;
    }
    return a.path.localeCompare(b.path);
  });
  return {
    description: meta.description,
    dirName: skillDirName(meta, slug),
    files,
    hash: typeof json.hash === "string" ? json.hash.slice(0, 128) : null,
    totalBytes,
  };
};

// ---- Targets ---------------------------------------------------------------------

/** Who a skill is installed on: an agent role, or an orchestrator. */
export const skillTargetValidator = v.union(
  v.object({ kind: v.literal("role"), id: v.id("agentRoles") }),
  v.object({ kind: v.literal("orchestrator"), id: v.id("orchestrators") })
);
export type SkillTarget = typeof skillTargetValidator.type;

export const targetKey = (target: SkillTarget): string =>
  `${target.kind}:${target.id}`;

/** Folder names for one session: collisions get `-2`, `-3`, … */
export const uniqueDirNames = (names: readonly string[]): string[] => {
  const used = new Set<string>();
  return names.map((name) => {
    let candidate = name;
    for (let suffix = 2; used.has(candidate); suffix += 1) {
      candidate = `${name.slice(0, MAX_NAME - 4)}-${suffix}`;
    }
    used.add(candidate);
    return candidate;
  });
};

/** Where a harness reads user-level skills (packages/runtime/src/skills.ts). */
export const harnessSkillsDir = (harnessId: string): string =>
  harnessId === "claude-code" ? "~/.claude/skills" : "~/.agents/skills";

/** The worker prompt's line naming its skills (none = no line). */
export const skillsPromptLine = (
  harnessId: string,
  skills: readonly { description: string; name: string }[]
): string => {
  if (skills.length === 0) {
    return "";
  }
  const dir = harnessSkillsDir(harnessId);
  const list = skills
    .map((skill) =>
      skill.description
        ? `- ${skill.name}: ${clip(skill.description, 200)}`
        : `- ${skill.name}`
    )
    .join("\n");
  return `Skills installed for you (in ${dir}/<name>/SKILL.md; read a skill's SKILL.md and follow it when the task fits):\n${list}`;
};

// ---- Tables (schema.ts) ----------------------------------------------------------

/** A skill a workspace installed: its folder, fetched from skills.sh. */
export const skillPackageFields = {
  organizationId: v.string(),
  /** skills.sh id, `<owner>/<repo>/<slug>`. */
  skillId: v.string(),
  /** The GitHub repository, `<owner>/<repo>`. */
  source: v.string(),
  slug: v.string(),
  /** Display name from the catalog. */
  name: v.string(),
  /** Folder name in an agent's home (`skillDirName`). */
  dirName: v.string(),
  description: v.string(),
  installs: v.number(),
  /** skills.sh content hash of the files, when it has one. */
  hash: v.union(v.string(), v.null()),
  /** File paths; the contents live in `skillFiles` (kept out of lists). */
  paths: v.array(v.string()),
  totalBytes: v.number(),
  fetchedAt: v.number(),
  addedBy: v.string(),
};

/** A stored skill's files, one row per package (up to MAX_SKILL_BYTES). */
export const skillFilesFields = {
  organizationId: v.string(),
  packageId: v.id("skillPackages"),
  files: v.array(skillFileValidator),
};

/** One skill on one role or orchestrator. */
export const skillInstallFields = {
  organizationId: v.string(),
  packageId: v.id("skillPackages"),
  roleId: v.optional(v.id("agentRoles")),
  orchestratorId: v.optional(v.id("orchestrators")),
  installedBy: v.string(),
  installedAt: v.number(),
};

/** Cached skills.sh searches (public data, shared by every workspace). */
/** A catalog skill's description, cached across workspaces. */
export const skillDescriptionCacheFields = {
  skillId: v.string(),
  description: v.string(),
  fetchedAt: v.number(),
};

export const skillCatalogCacheFields = {
  key: v.string(),
  skills: v.array(catalogSkillValidator),
  fetchedAt: v.number(),
};
