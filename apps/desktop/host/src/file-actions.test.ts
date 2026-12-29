import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentWrites } from "./agent-writes.ts";
import type { FileActionDeps, FileUndo } from "./file-actions.ts";
import { applyFileAction, undoFileAction } from "./file-actions.ts";
import { SnapshotStore } from "./snapshot-store.ts";

let base: string;
let folder: string;
let deps: FileActionDeps;
let roots: string[];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "file-actions-")));
  folder = join(base, "Shop");
  mkdirSync(folder);
  roots = [folder];
  deps = {
    snapshots: new SnapshotStore(join(base, "snapshots")),
    registry: new AgentWrites(),
  };
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

const undoOf = (result: Awaited<ReturnType<typeof applyFileAction>>) => {
  if (!(result.ok && result.undo)) {
    throw new Error(`no undo: ${JSON.stringify(result)}`);
  }
  return result.undo;
};

const undo = async (value: FileUndo, force = false) =>
  await undoFileAction(deps, { undo: value, roots, force });

test("an edit is undone back to the old content", async () => {
  const file = join(folder, "prices.txt");
  writeFileSync(file, "Coffee 3.00\nTea 2.50\n");
  const edited = await applyFileAction(deps, {
    op: "edit",
    path: file,
    find: "Tea 2.50",
    replace: "Tea 2.80",
    roots,
  });
  expect(readFileSync(file, "utf8")).toBe("Coffee 3.00\nTea 2.80\n");
  expect(await undo(undoOf(edited))).toEqual({ ok: true, path: file });
  expect(readFileSync(file, "utf8")).toBe("Coffee 3.00\nTea 2.50\n");
});

test("an edit changed again since is a conflict, then forced with a copy kept", async () => {
  const file = join(folder, "notes.txt");
  writeFileSync(file, "one");
  const edited = await applyFileAction(deps, {
    op: "edit",
    path: file,
    find: "one",
    replace: "two",
    roots,
  });
  writeFileSync(file, "three (the person's own edit)");
  const refused = await undo(undoOf(edited));
  expect(refused).toMatchObject({
    ok: false,
    code: "conflict",
    forceable: true,
  });
  expect(readFileSync(file, "utf8")).toBe("three (the person's own edit)");
  const before = (await deps.snapshots.list()).length;
  expect((await undo(undoOf(edited), true)).ok).toBe(true);
  expect(readFileSync(file, "utf8")).toBe("one");
  // The person's own version was kept before it was replaced.
  const after = await deps.snapshots.list();
  expect(after.length).toBe(before + 1);
});

test("an edit needs the passage exactly once", async () => {
  const file = join(folder, "a.txt");
  writeFileSync(file, "x x");
  const twice = await applyFileAction(deps, {
    op: "edit",
    path: file,
    find: "x",
    replace: "y",
    roots,
  });
  expect(twice).toMatchObject({ ok: false, code: "invalid" });
  expect(readFileSync(file, "utf8")).toBe("x x");
});

test("a move is undone, and a file moved again since is a conflict", async () => {
  const file = join(folder, "invoice.pdf");
  writeFileSync(file, "%PDF");
  const moved = await applyFileAction(deps, {
    op: "move",
    path: file,
    to: join(folder, "Invoices", "2026-12 invoice.pdf"),
    roots,
  });
  expect(moved).toMatchObject({ ok: true });
  expect(existsSync(file)).toBe(false);
  expect(await undo(undoOf(moved))).toMatchObject({ ok: true, path: file });
  expect(readFileSync(file, "utf8")).toBe("%PDF");

  const again = await applyFileAction(deps, {
    op: "move",
    path: file,
    to: join(folder, "renamed.pdf"),
    roots,
  });
  rmSync(join(folder, "renamed.pdf"));
  expect(await undo(undoOf(again))).toMatchObject({
    ok: false,
    code: "conflict",
    forceable: false,
  });
});

test("a move back never replaces a file that is there now", async () => {
  const file = join(folder, "menu.txt");
  writeFileSync(file, "old menu");
  const moved = await applyFileAction(deps, {
    op: "move",
    path: file,
    to: join(folder, "menu-2026.txt"),
    roots,
  });
  writeFileSync(file, "a new menu saved at the old name");
  const refused = await undo(undoOf(moved), true);
  expect(refused).toMatchObject({ ok: false, code: "conflict" });
  expect(readFileSync(file, "utf8")).toBe("a new menu saved at the old name");
});

test("a created file is taken away (kept as a copy); a delete is restored", async () => {
  const file = join(folder, "new.txt");
  const created = await applyFileAction(deps, {
    op: "write",
    path: file,
    content: "hello",
    roots,
  });
  expect(created).toMatchObject({ ok: true, created: true });
  expect((await undo(undoOf(created))).ok).toBe(true);
  expect(existsSync(file)).toBe(false);
  expect((await deps.snapshots.list()).length).toBe(1);

  writeFileSync(file, "keep me");
  const deleted = await applyFileAction(deps, {
    op: "delete",
    path: file,
    roots,
  });
  expect(existsSync(file)).toBe(false);
  expect((await undo(undoOf(deleted))).ok).toBe(true);
  expect(readFileSync(file, "utf8")).toBe("keep me");
});

test("restoring a deleted file over a new one asks first", async () => {
  const file = join(folder, "list.csv");
  writeFileSync(file, "a,b");
  const deleted = await applyFileAction(deps, {
    op: "delete",
    path: file,
    roots,
  });
  writeFileSync(file, "c,d");
  expect(await undo(undoOf(deleted))).toMatchObject({
    ok: false,
    code: "conflict",
    forceable: true,
  });
  expect(readFileSync(file, "utf8")).toBe("c,d");
});

test("an overwrite is undone; a pruned copy says it can't be undone", async () => {
  const file = join(folder, "stock.txt");
  writeFileSync(file, "10 boxes");
  const written = await applyFileAction(deps, {
    op: "write",
    path: file,
    content: "12 boxes",
    roots,
  });
  const value = undoOf(written);
  expect((await undo(value)).ok).toBe(true);
  expect(readFileSync(file, "utf8")).toBe("10 boxes");

  const gone: FileUndo = {
    op: "restore",
    path: file,
    snapshot: "00000000-0000-0000-0000-000000000000",
    expect: null,
  };
  expect(await undo(gone)).toMatchObject({ ok: false, code: "gone" });
});

test("nothing outside the person's folders is touched", async () => {
  const other = join(base, "Private", "secret.txt");
  mkdirSync(join(base, "Private"));
  writeFileSync(other, "no");
  for (const op of ["write", "edit", "delete"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: one op at a time.
    const result = await applyFileAction(deps, {
      op,
      path: other,
      content: "x",
      find: "no",
      replace: "yes",
      roots,
    });
    expect(result).toMatchObject({ ok: false, code: "forbidden" });
  }
  const sneaky = await applyFileAction(deps, {
    op: "write",
    path: join(folder, "..", "Private", "secret.txt"),
    content: "x",
    roots,
  });
  expect(sneaky.ok).toBe(false);
  expect(readFileSync(other, "utf8")).toBe("no");
});

test("the snapshot store keeps within its limits, oldest out first", async () => {
  let now = 1000;
  const store = new SnapshotStore(join(base, "bounded"), {
    limits: { maxEntries: 2, maxBytes: 1000, maxFileBytes: 10 },
    now: () => now,
  });
  const file = join(folder, "f.txt");
  writeFileSync(file, "12345");
  const first = await store.save(file, 5);
  now += 1;
  await store.save(file, 5);
  now += 1;
  const third = await store.save(file, 5);
  expect(await store.pathOf(first)).toBeNull();
  expect(await store.pathOf(third)).not.toBeNull();
  expect(
    readdirSync(store.dir).filter((name) => name !== "index.json")
  ).toHaveLength(2);
  expect(store.fits(11)).toBe(false);
  await expect(store.save(file, 11)).rejects.toThrow("too big");
});

test("copies older than the age limit are cleared", async () => {
  let now = 0;
  const store = new SnapshotStore(join(base, "aged"), {
    limits: { maxAgeMs: 100 },
    now: () => now,
  });
  const file = join(folder, "g.txt");
  writeFileSync(file, "x");
  const old = await store.save(file, 1);
  now = 500;
  await store.save(file, 1);
  expect(await store.pathOf(old)).toBeNull();
});
