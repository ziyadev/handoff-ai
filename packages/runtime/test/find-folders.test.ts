import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanQuery,
  findFolders,
  knownFolders,
  matchScore,
  resolveKnownFolder,
} from "../src/local/find-folders.ts";
import { handleLocalRepoRoute } from "../src/local/local-repos.ts";
import { installPolyfills } from "../src/local/platform/polyfills.ts";

const root = mkdtempSync(join(tmpdir(), "handoff-find-folders-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const dir = (...parts: string[]): string => {
  const path = join(root, ...parts);
  mkdirSync(path, { recursive: true });
  return path;
};

/** A fake home: Desktop, Documents, Downloads, code dirs and noise. */
const home = dir("home");
dir("home", "Desktop", "Budget 2026");
dir("home", "Documents", "Taxes");
dir("home", "Downloads");
const shop = dir("home", "code", "shop-app");
mkdirSync(join(shop, ".git"));
dir("home", "code", "shop-app", "node_modules", "budget-2026");
dir("home", ".cache", "budget-2026");
dir("home", "Library", "budget-2026");
dir("home", "projects", "client", "website");
dir("home", "Desktop", "проект");
dir("home", "Documents", "Café Notes");
writeFileSync(join(home, "Desktop", "budget.txt"), "not a folder\n");

const linux = { home, platform: "linux" as const, env: {} };

test("queries lose filler words", () => {
  expect(cleanQuery("the folder called 'Budget 2026'")).toBe("budget 2026");
  expect(cleanQuery("my website project")).toBe("website");
});

test("match scores: exact > prefix > contains > words > close spelling", () => {
  expect(matchScore("shop-app", "Shop App")).toBe(100);
  expect(matchScore("shop-app", "shop")).toBe(80);
  expect(matchScore("my-shop-app", "shop")).toBe(60);
  expect(matchScore("budget-2026-final", "2026 budget")).toBe(50);
  expect(matchScore("website", "websitr")).toBe(35);
  expect(matchScore("website", "taxes")).toBe(0);
});

test("names in any script and with accents match", async () => {
  expect(matchScore("проект", "проект")).toBe(100);
  expect(matchScore("文件夹", "文件")).toBe(80);
  expect(matchScore("Café Notes", "cafe notes")).toBe(100);
  expect(matchScore("مشروع", "website")).toBe(0);
  const found = await findFolders("the проект folder", linux);
  expect(found.ok && found.candidates[0]?.path).toBe(
    join(home, "Desktop", "проект").replaceAll("\\", "/")
  );
  const cafe = await findFolders("cafe notes", linux);
  expect(cafe.ok && cafe.candidates[0]?.name).toBe("Café Notes");
});

test("well-known folders resolve to their real paths", () => {
  expect(resolveKnownFolder("my desktop", linux)).toBe(join(home, "Desktop"));
  expect(resolveKnownFolder("Downloads", linux)).toBe(join(home, "Downloads"));
  expect(resolveKnownFolder("my documents", linux)).toBe(
    join(home, "Documents")
  );
  expect(resolveKnownFolder("home folder", linux)).toBe(home);
  expect(resolveKnownFolder("pictures", linux)).toBeUndefined();
  expect(resolveKnownFolder("shop-app", linux)).toBeUndefined();
});

test("Windows: OneDrive-redirected Desktop and Documents win", () => {
  const winHome = dir("winhome");
  const oneDrive = dir("winhome", "OneDrive - Contoso");
  dir("winhome", "OneDrive - Contoso", "Desktop");
  dir("winhome", "Desktop");
  dir("winhome", "Documents");
  dir("winhome", "Downloads");
  const known = knownFolders({
    home: winHome,
    platform: "win32",
    env: { OneDriveCommercial: oneDrive },
  });
  expect(known.desktop).toBe(join(oneDrive, "Desktop"));
  // No Documents in OneDrive: the local one.
  expect(known.documents).toBe(join(winHome, "Documents"));
  expect(known.downloads).toBe(join(winHome, "Downloads"));
  // Without the OneDrive variable: the plain folders.
  expect(knownFolders({ home: winHome, platform: "win32", env: {} })).toEqual({
    home: winHome,
    desktop: join(winHome, "Desktop"),
    documents: join(winHome, "Documents"),
    downloads: join(winHome, "Downloads"),
  });
});

test("Linux: XDG user dirs", () => {
  const xdgHome = dir("xdghome");
  dir("xdghome", "Schreibtisch");
  dir("xdghome", ".config");
  writeFileSync(
    join(xdgHome, ".config", "user-dirs.dirs"),
    'XDG_DESKTOP_DIR="$HOME/Schreibtisch"\n'
  );
  expect(
    resolveKnownFolder("desktop", { home: xdgHome, platform: "linux" })
  ).toBe(join(xdgHome, "Schreibtisch"));
});

test("finds folders by name in the likely places, skipping noise", async () => {
  const result = await findFolders("budget 2026", linux);
  expect(result).toEqual({
    ok: true,
    candidates: [
      {
        path: join(home, "Desktop", "Budget 2026"),
        name: "Budget 2026",
        git: false,
        score: 100,
      },
    ],
  });
  const code = await findFolders("the shop app folder", linux);
  expect(code.ok && code.candidates[0]).toEqual({
    path: shop,
    name: "shop-app",
    git: true,
    score: 100,
  });
  // Three levels below home: projects/client/website.
  const deep = await findFolders("website", linux);
  expect(deep.ok && deep.candidates.map((c) => c.path)).toEqual([
    join(home, "projects", "client", "website"),
  ]);
  expect(await findFolders("no-such-folder-anywhere", linux)).toEqual({
    ok: true,
    candidates: [],
  });
});

test("well-known names and paths answer directly; bad queries are refused", async () => {
  const desktop = await findFolders("my desktop", linux);
  expect(desktop.ok && desktop.candidates[0]?.path).toBe(join(home, "Desktop"));
  const byPath = await findFolders(shop, linux);
  expect(byPath.ok && byPath.candidates[0]?.path).toBe(shop);
  expect(await findFolders("", linux)).toMatchObject({
    ok: false,
    code: "invalid_query",
  });
  expect(await findFolders(42, linux)).toMatchObject({ ok: false });
});

test("folders added before are searched too and win a tie", async () => {
  const elsewhere = dir("elsewhere", "Taxes");
  const result = await findFolders("taxes", {
    ...linux,
    extraPaths: [elsewhere],
  });
  expect(result.ok && result.candidates.map((c) => c.path)).toEqual([
    elsewhere,
    join(home, "Documents", "Taxes"),
  ]);
});

test("POST /local-repo/find needs the secret and answers candidates", async () => {
  installPolyfills();
  const request = (body: unknown, token = "secret") =>
    new Request("http://runtime/local-repo/find", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const denied = await handleLocalRepoRoute(
    request({ query: "x" }, "wrong"),
    "secret"
  );
  expect(denied?.status).toBe(401);
  const response = await handleLocalRepoRoute(
    request({ query: shop }),
    "secret"
  );
  expect(await response?.json()).toEqual({
    ok: true,
    candidates: [{ path: shop, name: "shop-app", git: true, score: 100 }],
  });
});
