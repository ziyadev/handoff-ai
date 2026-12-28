/**
 * Folder watching on real files (a temp dir): exactly one run per file,
 * none for partial downloads, none for files the agent moved, catching up
 * after a restart, and the routine supervisor end to end with a stand-in
 * backend.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentWrites } from "./agent-writes.ts";
import type {
  FolderEvent,
  FolderWatchConfig,
  WatchState,
} from "./folder-watch.ts";
import { FolderWatcher } from "./folder-watch.ts";
import { moveRoutineFile } from "./routine-files.ts";
import { RoutineWatch } from "./routine-watch.ts";

const POLL_MS = 60;
const SETTLE_S = 0.3;

let dir: string;
let watched: string;
let watchers: FolderWatcher[] = [];

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const until = async (check: () => boolean, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error("timed out");
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling.
    await sleep(20);
  }
};

const config = (over: Partial<FolderWatchConfig> = {}): FolderWatchConfig => ({
  path: watched,
  fileTypes: "pdf",
  changes: ["added"],
  subfolders: true,
  settleSeconds: SETTLE_S,
  catchUp: true,
  ...over,
});

const startWatcher = async (
  over: Partial<FolderWatchConfig> = {},
  registry = new AgentWrites(),
  stateFile = join(dir, "state.json")
) => {
  const events: FolderEvent[] = [];
  const states: WatchState[] = [];
  const watcher = new FolderWatcher({
    config: config(over),
    agentWrites: registry,
    stateFile,
    pollMs: POLL_MS,
    onEvent: (event) => events.push(event),
    onState: (state) => states.push(state),
  });
  watchers.push(watcher);
  await watcher.start();
  return { events, states, watcher };
};

/** Lets the watcher scan past the settle period. */
const settle = () => sleep(SETTLE_S * 1000 + POLL_MS * 6);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "handoff-watch-"));
  watched = join(dir, "Downloads");
  mkdirSync(watched);
});

afterEach(() => {
  for (const watcher of watchers) {
    watcher.stop();
  }
  watchers = [];
  rmSync(dir, { recursive: true, force: true });
});

describe("folder watcher", () => {
  test("files already there don't count; each new file is one event", async () => {
    writeFileSync(join(watched, "old.pdf"), "old");
    const { events } = await startWatcher();
    writeFileSync(join(watched, "invoice.pdf"), "%PDF-1.4 invoice");
    writeFileSync(join(watched, "lease.pdf"), "%PDF-1.4 lease");
    writeFileSync(join(watched, "photo.png"), "png");
    await settle();
    await settle();
    expect(events.map((event) => event.file.name).sort()).toEqual([
      "invoice.pdf",
      "lease.pdf",
    ]);
    const invoice = events.find((event) => event.file.name === "invoice.pdf");
    expect(invoice).toMatchObject({
      change: "added",
      summary: "invoice.pdf was added to Downloads",
      file: { type: "PDF", size: 16, path: join(watched, "invoice.pdf") },
    });
  });

  test("a download in progress counts once, when it's finished and renamed", async () => {
    const { events } = await startWatcher();
    const partial = join(watched, "report.pdf.crdownload");
    writeFileSync(partial, "part 1");
    await sleep(150);
    appendFileSync(partial, " part 2");
    await settle();
    expect(events).toHaveLength(0);
    renameSync(partial, join(watched, "report.pdf"));
    await settle();
    expect(events.map((event) => event.file.name)).toEqual(["report.pdf"]);
    // A .part file never counts.
    writeFileSync(join(watched, "movie.pdf.part"), "x");
    await settle();
    expect(events).toHaveLength(1);
  });

  test("a file still being written waits until it stops changing (debounce)", async () => {
    const { events } = await startWatcher({ settleSeconds: 0.5 });
    const file = join(watched, "scan.pdf");
    writeFileSync(file, "a");
    for (let index = 0; index < 5; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: writing in chunks.
      await sleep(150);
      appendFileSync(file, "more");
      expect(events).toHaveLength(0);
    }
    await until(() => events.length === 1);
    await settle();
    expect(events).toHaveLength(1);
    expect(events[0]?.file.size).toBe(21);
  });

  test("files the agent moves inside the folder never count again", async () => {
    const registry = new AgentWrites();
    const { events } = await startWatcher(
      { changes: ["added", "deleted"] },
      registry
    );
    writeFileSync(join(watched, "invoice.pdf"), "%PDF invoice");
    await until(() => events.length === 1);
    const moved = await moveRoutineFile(
      {
        from: join(watched, "invoice.pdf"),
        to: join(watched, "Invoices", "2026-12 Acme invoice.pdf"),
        roots: [watched],
      },
      registry
    );
    expect(moved.ok).toBe(true);
    await settle();
    await settle();
    expect(events).toHaveLength(1);
    expect(
      existsSync(join(watched, "Invoices", "2026-12 Acme invoice.pdf"))
    ).toBe(true);
  });

  test("a handled file renamed by hand (or a shell mv) inside the folder doesn't count again", async () => {
    const { events } = await startWatcher();
    writeFileSync(join(watched, "a.pdf"), "a");
    await until(() => events.length === 1);
    renameSync(join(watched, "a.pdf"), join(watched, "renamed.pdf"));
    await settle();
    await settle();
    expect(events).toHaveLength(1);
  });

  test("deleted files count only when asked for", async () => {
    writeFileSync(join(watched, "gone.pdf"), "x");
    const { events } = await startWatcher({ changes: ["deleted"] });
    unlinkSync(join(watched, "gone.pdf"));
    await until(() => events.length === 1);
    expect(events[0]).toMatchObject({
      change: "deleted",
      summary: "gone.pdf was removed from Downloads",
    });
  });

  test("subfolders only when asked for", async () => {
    mkdirSync(join(watched, "inner"));
    const { events } = await startWatcher({ subfolders: false });
    writeFileSync(join(watched, "inner", "deep.pdf"), "x");
    writeFileSync(join(watched, "top.pdf"), "x");
    await settle();
    await settle();
    expect(events.map((event) => event.file.name)).toEqual(["top.pdf"]);
  });

  test("after a restart, files that came while it was off are handled once (catch-up)", async () => {
    const first = await startWatcher();
    writeFileSync(join(watched, "before.pdf"), "x");
    await until(() => first.events.length === 1);
    first.watcher.stop();
    writeFileSync(join(watched, "while-off.pdf"), "x");
    const second = await startWatcher();
    await until(() => second.events.length === 1);
    await settle();
    expect(second.events.map((event) => event.file.name)).toEqual([
      "while-off.pdf",
    ]);
  });

  test("without catch-up, files from while it was off are left alone", async () => {
    const first = await startWatcher({ catchUp: false });
    first.watcher.stop();
    writeFileSync(join(watched, "while-off.pdf"), "x");
    const second = await startWatcher({ catchUp: false });
    await settle();
    await settle();
    expect(second.events).toHaveLength(0);
  });

  test("a missing folder is reported, and watching resumes when it's back", async () => {
    rmSync(watched, { recursive: true });
    const { states, events } = await startWatcher();
    expect(states.at(-1)).toMatchObject({ state: "error" });
    mkdirSync(watched);
    await until(() => states.at(-1)?.state === "watching");
    writeFileSync(join(watched, "new.pdf"), "x");
    await until(() => events.length === 1);
  });
});

describe("moving files for a routine", () => {
  test("refuses paths outside the routine's folders, symlink escapes and overwrites", async () => {
    const outside = join(dir, "Private");
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.pdf"), "x");
    writeFileSync(join(watched, "a.pdf"), "a");
    writeFileSync(join(watched, "b.pdf"), "b");
    const roots = [watched];
    expect(
      await moveRoutineFile({
        from: join(outside, "secret.pdf"),
        to: join(watched, "s.pdf"),
        roots,
      })
    ).toMatchObject({ ok: false, code: "forbidden" });
    expect(
      await moveRoutineFile({
        from: join(watched, "a.pdf"),
        to: join(outside, "a.pdf"),
        roots,
      })
    ).toMatchObject({ ok: false, code: "forbidden" });
    expect(
      await moveRoutineFile({
        from: join(watched, "a.pdf"),
        to: join(watched, "..", "a.pdf"),
        roots,
      })
    ).toMatchObject({ ok: false, code: "forbidden" });
    symlinkSync(outside, join(watched, "link"));
    expect(
      await moveRoutineFile({
        from: join(watched, "a.pdf"),
        to: join(watched, "link", "a.pdf"),
        roots,
      })
    ).toMatchObject({ ok: false, code: "forbidden" });
    expect(
      await moveRoutineFile({
        from: join(watched, "a.pdf"),
        to: join(watched, "b.pdf"),
        roots,
      })
    ).toMatchObject({ ok: false, code: "exists" });
    expect(
      await moveRoutineFile({
        from: join(watched, "a.pdf"),
        to: join(watched, "bad|name.pdf"),
        roots,
      })
    ).toMatchObject({ ok: false, code: "invalid" });
    expect(existsSync(join(watched, "a.pdf"))).toBe(true);
  });

  test("moves into the destination (making folders) and back (undo)", async () => {
    const destination = join(dir, "Documents", "Invoices");
    writeFileSync(join(watched, "a.pdf"), "a");
    const roots = [watched, destination];
    const to = join(destination, "2026-12", "Acme.pdf");
    const moved = await moveRoutineFile({
      from: join(watched, "a.pdf"),
      to,
      roots,
    });
    expect(moved).toMatchObject({ ok: true });
    expect(existsSync(to)).toBe(true);
    const back = await moveRoutineFile({
      from: to,
      to: join(watched, "a.pdf"),
      roots,
    });
    expect(back).toMatchObject({ ok: true });
    expect(existsSync(join(watched, "a.pdf"))).toBe(true);
  });
});

describe("routine supervisor", () => {
  test("watches active folder routines, fires once per file, stops when paused", async () => {
    let list: unknown[] = [
      {
        routineId: "r1",
        name: "Rename and file PDFs",
        updatedAt: 1,
        trigger: { kind: "folder", ...config(), maxPerMinute: 10 },
      },
    ];
    const fired: Record<string, unknown>[] = [];
    const reported: Record<string, unknown>[] = [];
    const watch = new RoutineWatch({
      dataDir: dir,
      pollMs: POLL_MS,
      registry: new AgentWrites(),
      call: (path, args) => {
        if (path === "routines:watchList") {
          return Promise.resolve(list);
        }
        if (path === "routines:fireEvent") {
          fired.push(args ?? {});
        } else {
          reported.push(args ?? {});
        }
        return Promise.resolve({ status: "started" });
      },
    });
    await watch.sync();
    expect(watch.watching).toEqual(["r1"]);
    expect(reported[0]).toMatchObject({ routineId: "r1", state: "watching" });
    writeFileSync(join(watched, "one.pdf"), "1");
    writeFileSync(join(watched, "two.pdf"), "2");
    writeFileSync(join(watched, "three.pdf.part"), "3");
    await until(() => fired.length === 2);
    await settle();
    await watch.pumpAll();
    expect(fired).toHaveLength(2);
    expect(fired[0]).toMatchObject({
      routineId: "r1",
      event: { kind: "folder", file: { type: "PDF" } },
    });
    list = [];
    await watch.sync();
    expect(watch.watching).toEqual([]);
    writeFileSync(join(watched, "after-pause.pdf"), "x");
    await settle();
    expect(fired).toHaveLength(2);
    watch.stop();
  });
});
