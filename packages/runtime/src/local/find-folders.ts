/**
 * Finds a folder on the user's computer by name (desktop app), so a person
 * can say "work on my budget folder" or "clean up my desktop" without
 * typing a path. Served as `POST /local-repo/find` `{ query, extraPaths? }`
 * (local-repos.ts).
 *
 * - Well-known names ("my desktop", "downloads", "documents", "home") are
 *   resolved to their real paths, OneDrive-redirected folders on Windows and
 *   the XDG user dirs on Linux included.
 * - Anything else is searched by folder name (exact, prefix, contains, then
 *   close spellings) in the likely places: the home folder, Desktop,
 *   Documents, Downloads, OneDrive and common code folders (~/code, ~/dev,
 *   ~/projects, ~/src, ~/repos, ...), a few levels deep, within a time
 *   budget, skipping dependency, system and hidden folders.
 * - An absolute path is just checked.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { folderNameOf, normalizeLocalPath } from "../local-repo-spec.ts";

export interface FolderCandidate {
  /** Has a `.git` (agents work on a branch), else they work in it directly. */
  git: boolean;
  name: string;
  path: string;
  /** 100 = exact name or well-known folder; lower = looser match. */
  score: number;
}

export type FindFoldersResult =
  | { candidates: FolderCandidate[]; ok: true }
  | { code: "invalid_query"; message: string; ok: false };

export interface FindFoldersOptions {
  /** Process environment (Windows OneDrive variables). Default `process.env`. */
  env?: Record<string, string | undefined>;
  /** Folders already added: searched first and matched by name too. */
  extraPaths?: string[];
  /** The user's home folder. Default `os.homedir()`. */
  home?: string;
  /** How many levels below each search root (default 3). */
  maxDepth?: number;
  /** Most candidates returned (default 5). */
  maxResults?: number;
  platform?: NodeJS.Platform;
  /** Time budget for the walk (default 2 s). */
  timeBudgetMs?: number;
}

const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_MAX_RESULTS = 5;
const DEFAULT_TIME_BUDGET_MS = 2000;
const MAX_QUERY_LENGTH = 200;
const MAX_DIRS_VISITED = 20_000;

export const SCORE_EXACT = 100;
const SCORE_PREFIX = 80;
const SCORE_CONTAINS = 60;
const SCORE_WORDS = 50;
const SCORE_CLOSE = 35;
/** A candidate this far ahead of the next one is a clear pick. */
export const CLEAR_LEAD = 20;

/** Folders never worth walking into. */
const SKIPPED = new Set(
  [
    "node_modules",
    "appdata",
    "library",
    "application data",
    "local settings",
    "$recycle.bin",
    "system volume information",
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "vendor",
    "target",
    "dist",
    "build",
    "out",
    "__pycache__",
    "venv",
    "site-packages",
    "pods",
    "deriveddata",
    "go",
    "snap",
    "miniconda3",
    "anaconda3",
  ].map((name) => name.toLowerCase())
);

const LEADING_FILLER =
  /^(?:(?:please|the|my|our|a|an|this|that|in|on|at|inside|called|named|folder|directory|dir)\s+)+/u;
const TRAILING_FILLER = /(?:\s+(?:folder|directory|dir|project|repo))+$/u;
const QUOTES = /["'`“”‘’]/gu;
/** Anything but letters and digits, in any script ("проект", "文件", "مشروع"). */
const NON_ALNUM = /[^\p{L}\p{N}]+/gu;
const WORDS = /[\p{L}\p{N}]+/gu;
/** Accents, after NFKD: "Café" matches "cafe". */
const MARKS = /\p{M}+/gu;
const XDG_LINE = /^XDG_(?<key>[A-Z]+)_DIR="(?<value>.*)"$/u;
const HOME_VAR = /^\$HOME/u;

/** Well-known folder keys and the names people use for them. */
const KNOWN_ALIASES: Record<string, string> = {
  desktop: "desktop",
  "desktop folder": "desktop",
  documents: "documents",
  document: "documents",
  docs: "documents",
  "my documents": "documents",
  downloads: "downloads",
  download: "downloads",
  home: "home",
  "home folder": "home",
  "user folder": "home",
  "my files": "home",
  pictures: "pictures",
  photos: "pictures",
  images: "pictures",
  music: "music",
  videos: "videos",
  movies: "videos",
};

/** The folder name each well-known key has in the home folder. */
const KNOWN_DIR_NAMES: Record<string, string> = {
  desktop: "Desktop",
  documents: "Documents",
  downloads: "Downloads",
  pictures: "Pictures",
  music: "Music",
  videos: "Videos",
};

/** Code folders people keep projects in (searched as roots when present). */
const CODE_DIRS = [
  "code",
  "Code",
  "dev",
  "Dev",
  "Developer",
  "projects",
  "Projects",
  "src",
  "repos",
  "Repos",
  "git",
  "github",
  "GitHub",
  "workspace",
  "Workspace",
  "work",
  "Sites",
  join("Documents", "GitHub"),
  join("Documents", "Projects"),
  join("source", "repos"),
];

/** "my Budget  folder" -> "budget". */
export const cleanQuery = (raw: string): string =>
  raw
    .replace(QUOTES, "")
    .trim()
    .toLowerCase()
    .replace(LEADING_FILLER, "")
    .replace(TRAILING_FILLER, "")
    .trim();

const squash = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(MARKS, "")
    .toLowerCase()
    .replace(NON_ALNUM, "");

/** "Mon Projet ü" -> ["mon", "projet", "u"]. */
const squashWords = (text: string): string[] =>
  text.normalize("NFKD").replace(MARKS, "").toLowerCase().match(WORDS) ?? [];

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Linux `~/.config/user-dirs.dirs` (XDG_DESKTOP_DIR="$HOME/Desktop" ...). */
const xdgDirs = (home: string): Record<string, string> => {
  let text: string;
  try {
    text = readFileSync(join(home, ".config", "user-dirs.dirs"), "utf8");
  } catch {
    return {};
  }
  const dirs: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const { key, value } = XDG_LINE.exec(line.trim())?.groups ?? {};
    if (key && value) {
      dirs[key.toLowerCase()] = value.replace(HOME_VAR, home);
    }
  }
  return dirs;
};

/** OneDrive roots on Windows (personal and work), from the environment. */
const oneDriveRoots = (
  env: Record<string, string | undefined>,
  home: string
): string[] => {
  const roots = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.replaceAll("\\", "/"));
  roots.push(join(home, "OneDrive"));
  return [...new Set(roots)];
};

/**
 * The real path of each well-known folder that exists: OneDrive's Desktop
 * and Documents win on Windows (Known Folder Move), the XDG user dirs on
 * Linux, else `<home>/<Name>`.
 */
export const knownFolders = (
  options: Pick<FindFoldersOptions, "env" | "home" | "platform"> = {}
): Record<string, string> => {
  const home = options.home ?? homedir();
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const xdg = platform === "linux" ? xdgDirs(home) : {};
  const found: Record<string, string> = { home };
  for (const [key, dirName] of Object.entries(KNOWN_DIR_NAMES)) {
    const candidates = [
      ...(platform === "win32"
        ? oneDriveRoots(env, home).map((root) => join(root, dirName))
        : []),
      ...(xdg[key] ? [xdg[key]] : []),
      join(home, dirName),
    ];
    const path = candidates.find(isDirectory);
    if (path) {
      found[key] = path;
    }
  }
  return found;
};

/** The well-known folder a query names ("my desktop"), if any. */
export const resolveKnownFolder = (
  query: string,
  options: Pick<FindFoldersOptions, "env" | "home" | "platform"> = {}
): string | undefined => {
  const raw = query.replace(QUOTES, "").trim().toLowerCase();
  const key =
    KNOWN_ALIASES[raw] ??
    KNOWN_ALIASES[cleanQuery(raw)] ??
    KNOWN_ALIASES[raw.replace(LEADING_FILLER, "")];
  if (!key) {
    return;
  }
  return knownFolders(options)[key];
};

/** Levenshtein distance, capped (enough to spot a typo). */
const editDistance = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(
        Math.min(
          (previous[j] ?? 0) + 1,
          (current[j - 1] ?? 0) + 1,
          (previous[j - 1] ?? 0) + cost
        )
      );
    }
    previous = current;
  }
  return previous[b.length] ?? Math.max(a.length, b.length);
};

/** How well a folder name matches the query (0 = not at all). */
export const matchScore = (folderName: string, query: string): number => {
  const name = squash(folderName);
  const wanted = squash(query);
  if (!(name && wanted)) {
    return 0;
  }
  if (name === wanted) {
    return SCORE_EXACT;
  }
  if (name.startsWith(wanted)) {
    return SCORE_PREFIX;
  }
  if (wanted.length >= 3 && name.includes(wanted)) {
    return SCORE_CONTAINS;
  }
  const words = squashWords(query);
  if (words.length > 1 && words.every((word) => name.includes(word))) {
    return SCORE_WORDS;
  }
  const allowed = wanted.length >= 8 ? 2 : 1;
  if (wanted.length >= 4 && editDistance(name, wanted) <= allowed) {
    return SCORE_CLOSE;
  }
  return 0;
};

const isSkipped = (name: string): boolean =>
  name.startsWith(".") || SKIPPED.has(name.toLowerCase());

/** Where to look: added folders, the known folders, OneDrive, code dirs, home. */
const searchRoots = (options: FindFoldersOptions, home: string): string[] => {
  const known = knownFolders(options);
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const roots = [
    known.desktop,
    known.documents,
    known.downloads,
    ...CODE_DIRS.map((dir) => join(home, dir)),
    ...(platform === "win32" ? oneDriveRoots(env, home) : []),
    home,
  ].filter((root): root is string => Boolean(root) && isDirectory(root ?? ""));
  return [...new Set(roots)];
};

const candidateOf = (path: string, score: number): FolderCandidate => ({
  path: path.replaceAll("\\", "/"),
  name: folderNameOf(path.replaceAll("\\", "/")),
  git: existsSync(join(path, ".git")),
  score,
});

/** Best first: score, then the shallower path. */
const byRelevance = (a: FolderCandidate, b: FolderCandidate): number =>
  b.score - a.score || a.path.split("/").length - b.path.split("/").length;

interface WalkState {
  deadline: number;
  found: Map<string, FolderCandidate>;
  query: string;
  visited: Set<string>;
}

/** Subfolders of `path` worth a look ([] when unreadable). */
const subfolders = async (path: string): Promise<string[]> => {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() && !isSkipped(entry.name))
      .map((entry) => join(path, entry.name));
  } catch {
    return [];
  }
};

/** One level of the walk: records matches, returns the next level. */
const walkLevel = async (
  level: string[],
  state: WalkState
): Promise<string[]> => {
  const fresh = level.filter((path) => {
    const key = path.toLowerCase();
    const spent =
      state.visited.size >= MAX_DIRS_VISITED || Date.now() >= state.deadline;
    if (spent || state.visited.has(key)) {
      return false;
    }
    state.visited.add(key);
    return true;
  });
  const children = (await Promise.all(fresh.map(subfolders))).flat();
  for (const child of children) {
    const score = matchScore(
      folderNameOf(child.replaceAll("\\", "/")),
      state.query
    );
    if (score > 0) {
      const candidate = candidateOf(child, score);
      state.found.set(candidate.path.toLowerCase(), candidate);
    }
  }
  return children;
};

/**
 * Walks the search roots breadth-first (shallow matches first), a level at
 * a time, until the depth, the time budget or the visit cap runs out.
 */
const walk = async (
  roots: string[],
  query: string,
  options: FindFoldersOptions
): Promise<Map<string, FolderCandidate>> => {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const state: WalkState = {
    deadline: Date.now() + (options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS),
    found: new Map(),
    query,
    visited: new Set(),
  };
  let level = roots;
  for (let depth = 0; depth < maxDepth && level.length > 0; depth += 1) {
    if (Date.now() >= state.deadline) {
      break;
    }
    // biome-ignore lint/performance/noAwaitInLoops: each level needs the one before it.
    level = await walkLevel(level, state);
  }
  return state.found;
};

/** Finds folders matching `query` (a name, a well-known folder or a path). */
export const findFolders = async (
  rawQuery: unknown,
  options: FindFoldersOptions = {}
): Promise<FindFoldersResult> => {
  if (
    typeof rawQuery !== "string" ||
    rawQuery.trim() === "" ||
    rawQuery.length > MAX_QUERY_LENGTH
  ) {
    return {
      ok: false,
      code: "invalid_query",
      message: "Say which folder to look for, e.g. its name.",
    };
  }
  const home = options.home ?? homedir();
  const maxResults = options.maxResults ?? DEFAULT_MAX_RESULTS;
  const asPath = normalizeLocalPath(rawQuery);
  if (asPath.ok) {
    return {
      ok: true,
      candidates: isDirectory(asPath.path)
        ? [candidateOf(asPath.path, SCORE_EXACT)]
        : [],
    };
  }
  const known = resolveKnownFolder(rawQuery, { ...options, home });
  if (known) {
    return { ok: true, candidates: [candidateOf(known, SCORE_EXACT)] };
  }
  const query = cleanQuery(rawQuery);
  if (squash(query) === "") {
    return {
      ok: false,
      code: "invalid_query",
      message: "Say which folder to look for, e.g. its name.",
    };
  }
  const added = (options.extraPaths ?? [])
    .filter(isDirectory)
    .map((path) => candidateOf(path, matchScore(folderNameOf(path), query)))
    .filter((candidate) => candidate.score > 0);
  const found = await walk(searchRoots(options, home), query, options);
  for (const candidate of added) {
    // An added folder wins a tie: it's the one they've used before.
    found.set(candidate.path.toLowerCase(), {
      ...candidate,
      score: candidate.score + 1,
    });
  }
  return {
    ok: true,
    candidates: [...found.values()].sort(byRelevance).slice(0, maxResults),
  };
};
