import { afterAll, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { HostContainer } from "../src/local/platform/host-container.ts";
import { confinedEnv } from "../src/local/platform/host-env.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "handoff-app-folder-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Every file under `dir`, as paths relative to it. */
const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));

/** Where tools write when told nothing else (host-env.ts confinedEnv). */
const WRITERS = [
  "HOME",
  "USERPROFILE",
  "TMPDIR",
  "TEMP",
  "TMP",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "npm_config_prefix",
  "npm_config_cache",
  "BUN_INSTALL_CACHE_DIR",
  "PIP_CACHE_DIR",
  "UV_CACHE_DIR",
  "PLAYWRIGHT_BROWSERS_PATH",
];

test("every place a tool writes by default is in the app's folder", () => {
  const env = confinedEnv({
    cache: "/data/cache",
    home: "/data/sandboxes/run/home/agent",
    tmp: "/data/sandboxes/run/tmp",
    platform: "linux",
  });
  expect(Object.keys(env).sort()).toEqual([...WRITERS].sort());
  for (const [name, value] of Object.entries(env)) {
    expect(`${name}=${value}`).toStartWith(`${name}=/data/`);
  }
});

test("a run on a clean profile leaves nothing outside the app folder and the attached folder", async () => {
  // The person's computer: their home, the system temp folder, and the
  // folder they attached to the task.
  const profile = join(root, "profile");
  const systemTemp = join(root, "system-temp");
  const attached = join(root, "attached");
  const dataDir = join(root, "app-data");
  for (const dir of [profile, systemTemp, attached, dataDir]) {
    mkdirSync(dir, { recursive: true });
  }
  const saved = {
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    APPDATA: process.env.APPDATA,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
  };
  Object.assign(process.env, {
    HOME: profile,
    TMPDIR: systemTemp,
    APPDATA: join(profile, "AppData", "Roaming"),
    LOCALAPPDATA: join(profile, "AppData", "Local"),
  });
  try {
    const container = new HostContainer({
      root: join(dataDir, "sandboxes", "run"),
      cacheDir: join(dataDir, "cache"),
      pathBefore: [],
      pathAfter: [],
    });
    container.start();
    container.mountWorkFolder(attached);
    // What tools do when told nothing else: write under each default
    // location, `~`, and the task's own folder.
    const script = [
      ...WRITERS.map(
        (name) =>
          `mkdir -p "$${name}/probe" && echo x > "$${name}/probe/${name}"`
      ),
      "echo x > ~/.tool-rc",
      "echo x > /home/agent/work/result.txt",
    ].join(" && ");
    const run = await container.exec(["sh", "-c", script], {
      cwd: "/home/agent/work",
    });
    const output = await run.output();
    expect(new TextDecoder().decode(output.stderr)).toBe("");
    expect(output.exitCode).toBe(0);

    expect(filesUnder(profile)).toEqual([]);
    expect(filesUnder(systemTemp)).toEqual([]);
    expect(filesUnder(attached)).toEqual(["result.txt"]);
    const inApp = filesUnder(dataDir);
    for (const name of WRITERS) {
      expect(inApp.some((file) => file.endsWith(name))).toBe(true);
    }
    await container.destroy();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});
