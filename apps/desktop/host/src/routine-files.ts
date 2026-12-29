/**
 * `POST /local/routine-files/move` (served on the runtime port, bearer =
 * SERVICE_SECRET): moves or renames one file for a folder routine's run
 * (the lead's move_file, packages/backend/convex/routineFiles.ts) or its
 * Undo. Rules, checked on real paths (links resolved):
 * - `from` is a file and `to` lands inside one of `roots` (the routine's
 *   watched folder and destination): nothing else on the computer;
 * - an existing file is never replaced, and nothing is deleted;
 * - missing folders under a root are made;
 * - across disks it copies, checks the size, then removes the original.
 * Both paths go into agent-writes.ts, so the folder watcher doesn't treat
 * the move as a new file.
 */
import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  realpath,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import { homedir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import type { AgentWrites } from "./agent-writes.ts";
import { agentWrites } from "./agent-writes.ts";
import { identityOf } from "./folder-rules.ts";
import { platformOf } from "./watcher-policy.ts";
import { runCheck } from "./watcher-sandbox.ts";

export const MOVE_PATH = "/local/routine-files/move";
export const PLACES_PATH = "/local/routine-files/places";
/** A test run of a check the trigger builder wrote (watcher-sandbox.ts). */
export const CHECK_PATH = "/local/routine-watch/check";
const NAME_MAX = 255;
const INVALID_NAME = /[<>:"|?*]/u;
/** Below space: control characters no file name may hold. */
const FIRST_PRINTABLE = 32;
const hasControl = (name: string): boolean =>
  [...name].some((char) => (char.codePointAt(0) ?? 0) < FIRST_PRINTABLE);

type MoveResult =
  | { from: string; ok: true; to: string }
  | { code: string; message: string; ok: false };

const refuse = (code: string, message: string): MoveResult => ({
  ok: false,
  code,
  message,
});

const CASE_INSENSITIVE =
  process.platform === "win32" || process.platform === "darwin";

const fold = (path: string): string =>
  CASE_INSENSITIVE ? path.toLowerCase() : path;

/** `child` is `root` or inside it (both real, absolute paths). */
export const isInside = (root: string, child: string): boolean => {
  const rel = relative(fold(root), fold(child));
  return rel === "" || !(rel.startsWith("..") || isAbsolute(rel));
};

/** The real path of `path`'s nearest existing folder, plus the rest. */
export const realTarget = async (
  path: string,
  missing: string[] = []
): Promise<{ missing: string[]; real: string }> => {
  try {
    return { real: await realpath(path), missing };
  } catch (error) {
    const parent = dirname(path);
    if (parent === path) {
      throw new Error("no existing folder", { cause: error });
    }
    return await realTarget(parent, [basename(path), ...missing]);
  }
};

export const realRoots = async (
  roots: readonly string[]
): Promise<string[]> => {
  const real: string[] = [];
  for (const root of roots) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: a few roots.
      real.push(await realpath(root));
    } catch {
      // A root that's gone (destination not made yet): its parent may exist.
      try {
        const target = await realTarget(root);
        real.push(join(target.real, ...target.missing));
      } catch {
        // Unusable.
      }
    }
  }
  return real;
};

const exists = async (path: string): Promise<boolean> => {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
};

/** Moves across disks: copy, check, then remove the original. */
const moveAcrossDisks = async (from: string, to: string): Promise<void> => {
  await copyFile(from, to);
  const [source, copy] = await Promise.all([stat(from), stat(to)]);
  if (source.size !== copy.size) {
    await unlink(to);
    throw new Error("the copy came out a different size");
  }
  await unlink(from);
};

export const checkName = (to: string): string | null => {
  const name = basename(to);
  if (!name || name === "." || name === "..") {
    return "Give the file a name.";
  }
  if (name.length > NAME_MAX || INVALID_NAME.test(name) || hasControl(name)) {
    return `"${name}" isn't a file name this computer accepts: avoid < > : " | ? * and keep it short.`;
  }
  return null;
};

/** One move, with every rule above. */
export const moveRoutineFile = async (
  input: { from: unknown; roots: unknown; to: unknown },
  registry: AgentWrites = agentWrites
): Promise<MoveResult> => {
  const { from, to, roots } = input;
  if (
    typeof from !== "string" ||
    typeof to !== "string" ||
    !Array.isArray(roots)
  ) {
    return refuse("bad_request", "from, to and roots are required.");
  }
  if (!(isAbsolute(from) && isAbsolute(to))) {
    return refuse(
      "invalid",
      "Use full paths for both the file and where it goes."
    );
  }
  const nameProblem = checkName(to);
  if (nameProblem) {
    return refuse("invalid", nameProblem);
  }
  const allowed = await realRoots(
    roots.filter((root): root is string => typeof root === "string")
  );
  if (allowed.length === 0) {
    return refuse("not_found", "The routine's folders aren't there any more.");
  }
  let source: string;
  try {
    source = await realpath(from);
  } catch {
    return refuse("not_found", `There's no file at ${from} any more.`);
  }
  const sourceStats = await stat(source);
  if (!sourceStats.isFile()) {
    return refuse("invalid", "Only files can be moved this way, not folders.");
  }
  if (!allowed.some((root) => isInside(root, source))) {
    return refuse(
      "forbidden",
      `${from} is outside this routine's folders: you may only touch ${roots.join(" and ")}.`
    );
  }
  let target: string;
  try {
    const found = await realTarget(dirname(resolve(to)));
    target = join(found.real, ...found.missing, basename(to));
  } catch {
    return refuse("invalid", `There's no folder for ${to}.`);
  }
  if (!allowed.some((root) => isInside(root, target) && target !== root)) {
    return refuse(
      "forbidden",
      `${to} is outside this routine's folders: you may only use ${roots.join(" and ")}.`
    );
  }
  if (fold(target) === fold(source)) {
    return refuse("invalid", "That's where the file already is.");
  }
  if (await exists(target)) {
    return refuse(
      "exists",
      `A file named ${basename(target)} is already there: pick another name (nothing was replaced).`
    );
  }
  // Before the move: the watcher may scan mid-way.
  registry.add(
    [source, target],
    identityOf({
      size: sourceStats.size,
      mtimeMs: sourceStats.mtimeMs,
      ino: Number(sourceStats.ino),
      dev: Number(sourceStats.dev),
    })
  );
  try {
    await mkdir(dirname(target), { recursive: true });
    try {
      await rename(source, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EXDEV") {
        throw error;
      }
      await moveAcrossDisks(source, target);
    }
  } catch (error) {
    return refuse(
      "failed",
      `Couldn't move the file: ${(error as Error).message}`
    );
  }
  // A copy across disks is a new file (new inode): remember its identity too.
  try {
    const moved = await stat(target);
    registry.add(
      [target],
      identityOf({
        size: moved.size,
        mtimeMs: moved.mtimeMs,
        ino: Number(moved.ino),
        dev: Number(moved.dev),
      })
    );
  } catch {
    // Moved; only the extra guard is missing.
  }
  return { ok: true, from: source, to: target };
};

export const authorized = (request: Request, secret: string): boolean => {
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

/**
 * The usual folders on this computer (for "Tidy my Downloads" and the
 * folder picker's suggestions); only the ones that exist.
 */
export const commonPlaces = (
  home: string = homedir()
): { home: string; places: Record<string, string> } => {
  const places: Record<string, string> = {};
  for (const [key, name] of [
    ["downloads", "Downloads"],
    ["desktop", "Desktop"],
    ["documents", "Documents"],
    ["pictures", "Pictures"],
  ] as const) {
    const path = join(home, name);
    if (existsSync(path)) {
      places[key] = path;
    }
  }
  return { home, places };
};

const refusal = (status: number, code: string, message: string): Response =>
  Response.json({ ok: false, code, message }, { status });

/**
 * `POST /local/routine-watch/check` `{ code, network }`: runs a check once
 * in the sandbox, so the person sees what it says right now before they
 * approve it ("Right now: Connected to Home-WiFi").
 */
const checkRoute = async (
  request: Request,
  serviceSecret: string
): Promise<Response> => {
  if (request.method !== "POST") {
    return refusal(405, "bad_request", "Use POST.");
  }
  if (!authorized(request, serviceSecret)) {
    return refusal(401, "unauthorized", "Missing or invalid token.");
  }
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) {
    return refusal(400, "bad_request", "Body must be a JSON object.");
  }
  const { code, network } = body as Record<string, unknown>;
  if (typeof code !== "string") {
    return refusal(400, "bad_request", "code must be a string.");
  }
  const outcome = await runCheck({ code, network: network === true });
  return outcome.ok
    ? Response.json({
        ok: true,
        fired: outcome.fired,
        ...(outcome.details ? { details: outcome.details } : {}),
      })
    : Response.json({
        ok: false,
        code: "check_failed",
        message: outcome.error,
      });
};

/** The host's routes for routine file work (runtime extraRoutes). */
export const routineFileRoutes =
  (serviceSecret: string) =>
  async (request: Request): Promise<Response | undefined> => {
    const { pathname } = new URL(request.url);
    if (pathname === PLACES_PATH) {
      return authorized(request, serviceSecret)
        ? Response.json({
            ok: true,
            ...commonPlaces(),
            platform: platformOf(),
          })
        : Response.json(
            {
              ok: false,
              code: "unauthorized",
              message: "Missing or invalid token.",
            },
            { status: 401 }
          );
    }
    if (pathname === CHECK_PATH) {
      return await checkRoute(request, serviceSecret);
    }
    if (pathname !== MOVE_PATH) {
      return;
    }
    if (request.method !== "POST") {
      return Response.json(
        { ok: false, code: "bad_request", message: "Use POST." },
        { status: 405 }
      );
    }
    if (!authorized(request, serviceSecret)) {
      return Response.json(
        {
          ok: false,
          code: "unauthorized",
          message: "Missing or invalid token.",
        },
        { status: 401 }
      );
    }
    const body: unknown = await request.json().catch(() => null);
    if (typeof body !== "object" || body === null) {
      return Response.json(
        {
          ok: false,
          code: "bad_request",
          message: "Body must be a JSON object.",
        },
        { status: 400 }
      );
    }
    const record = body as Record<string, unknown>;
    return Response.json(
      await moveRoutineFile({
        from: record.from,
        to: record.to,
        roots: record.roots,
      })
    );
  };
