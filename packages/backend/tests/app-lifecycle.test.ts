import { describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getFunctionName } from "convex/server";
import {
  CASCADE_BATCH,
  confirmMatches,
  copyName,
  isListed,
  needsTypedConfirm,
} from "../convex/appLifecycleModel";
import { FakeDb } from "./fake-db";
import { gymApp, kioskApp, sampleMembers } from "./fixtures/apps";

// App lifecycle (appLifecycle.ts): rename, icon, duplicate (records copied
// in batches), archive and restore (hidden from Apps and the agent's
// lists, kept), delete (hidden at once, tombstone, routines paused,
// records / versions / settings removed in batches, typed confirmation
// over 100 records, databases only it used forgotten), export, and that no
// agent tool can delete or archive an app.

const ORG = "org_1";
const CONVEX_DIR = fileURLToPath(new URL("../convex/", import.meta.url));
const APP_REMOVING_TOOL =
  /^(?:delete|remove|archive|destroy|drop)_(?:app|apps|artifact)s?$/u;
const QUOTED_TOOL =
  /"(?:delete|remove|archive|destroy|drop)_(?:app|apps|artifact)s?"/gu;
const active = () =>
  Promise.resolve({
    userId: "user_dana",
    access: { organization: { id: ORG } },
  });
mock.module("../convex/workspaces", () => ({
  resolveActive: active,
  requireActive: active,
  requirePermission: active,
}));
const realWake = await import("../convex/orchestratorWake");
mock.module("../convex/orchestratorWake", () => ({
  ...realWake,
  wakeOrchestrator: () => Promise.resolve("event_1"),
}));
const realNotify = await import("../convex/routineNotify");
const stopped: { routineId: string; reason: string }[] = [];
mock.module("../convex/routineNotify", () => ({
  ...realNotify,
  notifyRoutineStopped: (
    _ctx: unknown,
    routine: { _id: string },
    reason: string
  ) => {
    stopped.push({ routineId: routine._id, reason });
    return Promise.resolve(1);
  },
}));

const artifacts = await import("../convex/artifacts");
const apps = await import("../convex/apps");
const lifecycle = await import("../convex/appLifecycle");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = <T>(fn: unknown, ctx: unknown, args: unknown) =>
  (fn as { _handler: Handler })._handler(ctx, args) as Promise<T>;

const handlerOf = (name: string): unknown => {
  if (name === "appLifecycle:copyRecords") {
    return lifecycle.copyRecords;
  }
  if (name === "appLifecycle:cascade") {
    return lifecycle.cascade;
  }
  return null;
};

interface Scheduled {
  args: Record<string, unknown>;
  fn: unknown;
}

const setup = async () => {
  const db = new FakeDb();
  const scheduled: Scheduled[] = [];
  const ctx = {
    db,
    scheduler: {
      runAfter: (_ms: number, fn: unknown, args: Record<string, unknown>) => {
        scheduled.push({ fn, args });
        return Promise.resolve(`job_${scheduled.length}`);
      },
      cancel: () => Promise.resolve(),
    },
  };
  const threadId = await db.insert("threads", {
    organizationId: ORG,
    number: 4,
    title: "Gym",
    leadOrchestratorId: "orch_1",
  });
  await db.insert("threadAgents", {
    organizationId: ORG,
    threadId,
    key: "handoff",
    name: "Handoff",
    kind: "orchestrator",
    orchestratorId: "orch_1",
  });
  // Runs scheduled internal mutations (copy and delete batches) until none are left.
  const drain = async () => {
    let rounds = 0;
    while (scheduled.length > 0 && rounds < 100) {
      rounds += 1;
      const next = scheduled.shift() as Scheduled;
      const handler = handlerOf(getFunctionName(next.fn as never));
      // Actions (forgetting databases) talk to the runtime: skipped here.
      if (!handler) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: in order, like the scheduler.
      await run(handler, ctx, next.args);
    }
  };
  return { db, ctx, threadId, scheduled, drain };
};

const TODAY = "2026-12-29";

const makeGym = async (ctx: unknown, threadId: string): Promise<string> => {
  const made = await run<{ artifactId: string }>(
    artifacts.createForAgent,
    ctx,
    {
      actor: { threadId },
      title: gymApp.name,
      content: { kind: "app", definition: JSON.stringify(gymApp) },
    }
  );
  for (const values of sampleMembers(TODAY)) {
    // biome-ignore lint/performance/noAwaitInLoops: in order.
    await run(artifacts.addRow, ctx, {
      artifactId: made.artifactId,
      collection: "members",
      values,
    });
  }
  return made.artifactId;
};

/** Adds `count` records straight into the table (a big app). */
const bulkRecords = async (db: FakeDb, artifactId: string, count: number) => {
  for (let index = 0; index < count; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: setup.
    await db.insert("artifactRows", {
      artifactId,
      organizationId: ORG,
      collection: "members",
      values: { name: `Member ${index}` },
      createdBy: "user:user_dana",
      createdAt: index,
      updatedAt: index,
    });
  }
  const app = await db.get("artifacts", artifactId);
  await db.patch("artifacts", artifactId, {
    rowCount: ((app?.rowCount as number | undefined) ?? 0) + count,
  });
};

describe("lifecycle rules", () => {
  test("typed confirmation over 100 records, compared loosely", () => {
    expect(needsTypedConfirm(100)).toBe(false);
    expect(needsTypedConfirm(101)).toBe(true);
    expect(confirmMatches("  iron house  MEMBERS ", "Iron House Members")).toBe(
      true
    );
    expect(confirmMatches("Iron House", "Iron House Members")).toBe(false);
  });

  test("a copy's name stays within the limit", () => {
    expect(copyName("Gym", 60)).toBe("Gym (copy)");
    expect(copyName("x".repeat(60), 60)).toHaveLength(60);
  });

  test("archived and deleting apps aren't listed", () => {
    expect(isListed({})).toBe(true);
    expect(isListed({ archivedAt: 1 })).toBe(false);
    expect(isListed({ deletingAt: 1 })).toBe(false);
  });
});

describe("rename, icon, duplicate", () => {
  test("rename and a new icon are new versions by the person", async () => {
    const { db, ctx, threadId } = await setup();
    const appId = await makeGym(ctx, threadId);
    await run(lifecycle.rename, ctx, {
      artifactId: appId,
      title: "  Iron   House  ",
    });
    await run(lifecycle.setIcon, ctx, {
      artifactId: appId,
      icon: "heart",
      accent: "rose",
    });
    const app = await db.get("artifacts", appId);
    expect(app?.title).toBe("Iron House");
    expect(app?.app).toMatchObject({ icon: "heart", accent: "rose" });
    expect(app?.latestVersion).toBe(3);
    const versions = db
      .rows("artifactVersions")
      .filter((row) => row.artifactId === appId);
    expect(versions.at(-1)?.authorKey).toBe("user:user_dana");
    const definition = JSON.parse(
      (versions.at(-1)?.content as { definition: string } | undefined)
        ?.definition ?? "{}"
    );
    expect(definition.name).toBe("Iron House");
    await expect(
      run(lifecycle.rename, ctx, { artifactId: appId, title: "   " })
    ).rejects.toThrow("Give the app a name");
    await expect(
      run(lifecycle.setIcon, ctx, { artifactId: appId, icon: "unicorn" })
    ).rejects.toThrow("icon");
    expect(db.rows("auditLog").some((row) => row.tool === "apps_rename")).toBe(
      true
    );
  });

  test("duplicate copies the definition and every record, in batches", async () => {
    const { db, ctx, threadId, drain } = await setup();
    const appId = await makeGym(ctx, threadId);
    await bulkRecords(db, appId, CASCADE_BATCH + 50);
    const before = (await db.get("artifacts", appId))?.rowCount as number;
    const copy = await run<{ artifactId: string; title: string }>(
      lifecycle.duplicate,
      ctx,
      { artifactId: appId }
    );
    expect(copy.title).toBe("Iron House Members (copy)");
    await drain();
    const copied = db
      .rows("artifactRows")
      .filter((row) => row.artifactId === copy.artifactId);
    expect(copied).toHaveLength(before);
    expect((await db.get("artifacts", copy.artifactId))?.rowCount).toBe(before);
    // The original keeps its own.
    expect(
      db.rows("artifactRows").filter((row) => row.artifactId === appId)
    ).toHaveLength(before);
  });
});

describe("archive and restore", () => {
  test("archived apps leave Apps and the agent's list, and come back", async () => {
    const { ctx, threadId } = await setup();
    const appId = await makeGym(ctx, threadId);
    const other = await makeGym(ctx, threadId);
    await run(lifecycle.archive, ctx, { artifactId: appId });
    const listed = await run<{ _id: string }[]>(artifacts.apps, ctx, {});
    expect(listed.map((row) => row._id)).toEqual([other]);
    const archived = await run<{ _id: string }[]>(
      artifacts.archivedApps,
      ctx,
      {}
    );
    expect(archived.map((row) => row._id)).toEqual([appId]);
    const gone = await run<{ status: string } | null>(lifecycle.gone, ctx, {
      artifactId: appId,
    });
    expect(gone?.status).toBe("archived");
    // Still opens, records and all.
    const records = await run<Partial<Record<string, unknown[]>>>(
      apps.records,
      ctx,
      {
        artifactId: appId,
        collections: ["members"],
      }
    );
    expect(records.members?.length).toBeGreaterThan(0);

    await run(lifecycle.restore, ctx, { artifactId: appId });
    const back = await run<{ _id: string }[]>(artifacts.apps, ctx, {});
    expect(back.map((row) => row._id).sort()).toEqual([appId, other].sort());
    expect(await run(artifacts.archivedApps, ctx, {})).toEqual([]);
  });
});

describe("delete", () => {
  test("cascades records, versions and settings; pauses routines; keeps a tombstone", async () => {
    const { db, ctx, threadId, drain, scheduled } = await setup();
    const appId = await makeGym(ctx, threadId);
    const keep = await makeGym(ctx, threadId);
    await bulkRecords(db, appId, CASCADE_BATCH * 2 + 3);
    await run(lifecycle.rename, ctx, { artifactId: appId, title: "Old gym" });
    await db.insert("appDataSettings", {
      artifactId: appId,
      refreshSeconds: 60,
    });
    const watcher = await db.insert("routines", {
      organizationId: ORG,
      name: "Welcome new members",
      prompt: "Send a welcome",
      trigger: { kind: "form_entry", artifactId: appId },
      triggerKind: "form_entry",
      status: "active",
      createdAt: 1,
      updatedAt: 1,
    });
    const writer = await db.insert("routines", {
      organizationId: ORG,
      name: "Nightly import",
      prompt: `Write the day's sign-ups into app_id ${appId}`,
      status: "active",
      createdAt: 2,
      updatedAt: 2,
    });
    const bystander = await db.insert("routines", {
      organizationId: ORG,
      name: "Other",
      prompt: `Look at ${keep}`,
      status: "active",
      createdAt: 3,
      updatedAt: 3,
    });

    const summary = await run<{
      records: number;
      routines: { _id: string }[];
      typedConfirm: boolean;
    }>(lifecycle.summary, ctx, { artifactId: appId });
    expect(summary.typedConfirm).toBe(true);
    expect(summary.routines.map((row) => row._id).sort()).toEqual(
      [watcher, writer].sort()
    );

    await expect(
      run(lifecycle.remove, ctx, { artifactId: appId })
    ).rejects.toThrow("type its name");
    await expect(
      run(lifecycle.remove, ctx, { artifactId: appId, confirm: "Old" })
    ).rejects.toThrow("type its name");
    const result = await run<{ records: number; routinesPaused: number }>(
      lifecycle.remove,
      ctx,
      { artifactId: appId, confirm: "old GYM" }
    );
    expect(result.routinesPaused).toBe(2);

    // Hidden at once: nothing reads it, though its rows are still there.
    expect(await run(artifacts.get, ctx, { artifactId: appId })).toBeNull();
    const listed = await run<{ _id: string }[]>(artifacts.apps, ctx, {});
    expect(listed.map((row) => row._id)).toEqual([keep]);
    expect(
      db.rows("artifactRows").some((row) => row.artifactId === appId)
    ).toBe(true);
    // Agents can't touch it.
    await expect(
      run(apps.writeRecordsForAgent, ctx, {
        actor: { threadId },
        artifactId: appId,
        collection: "members",
        add: [{ name: "Ghost" }],
      })
    ).rejects.toThrow("was deleted");
    expect(scheduled.length).toBeGreaterThan(0);

    await drain();
    expect(await db.get("artifacts", appId)).toBeNull();
    expect(
      db.rows("artifactRows").filter((row) => row.artifactId === appId)
    ).toEqual([]);
    expect(
      db.rows("artifactVersions").filter((row) => row.artifactId === appId)
    ).toEqual([]);
    expect(db.rows("appDataSettings")).toEqual([]);
    // The other app is untouched.
    expect(
      db.rows("artifactRows").filter((row) => row.artifactId === keep).length
    ).toBeGreaterThan(0);

    const [tombstone] = db.rows("deletedApps");
    expect(tombstone).toMatchObject({
      artifactId: appId,
      title: "Old gym",
      done: true,
      records: CASCADE_BATCH * 2 + 3 + sampleMembers(TODAY).length,
    });
    expect(await run(lifecycle.gone, ctx, { artifactId: appId })).toMatchObject(
      { status: "deleted", title: "Old gym", byYou: true }
    );

    expect((await db.get("routines", watcher))?.pauseReason).toBe(
      "app_deleted"
    );
    expect((await db.get("routines", writer))?.status).toBe("paused");
    expect((await db.get("routines", bystander))?.status).toBe("active");
    expect(stopped.map((row) => row.reason)).toContain("app_deleted");
    expect(db.rows("auditLog").some((row) => row.tool === "apps_delete")).toBe(
      true
    );
  });

  test("a small app deletes without typing; an app that shared its records reads empty", async () => {
    const { db, ctx, threadId, drain } = await setup();
    const home = await makeGym(ctx, threadId);
    const kiosk = kioskApp(home);
    const linked = await run<{ artifactId: string }>(
      artifacts.createForAgent,
      ctx,
      {
        actor: { threadId },
        title: kiosk.name,
        content: { kind: "app", definition: JSON.stringify(kiosk) },
      }
    );
    const summary = await run<{ linkedFrom: { _id: string }[] }>(
      lifecycle.summary,
      ctx,
      { artifactId: home }
    );
    expect(summary.linkedFrom.map((row) => row._id)).toEqual([
      linked.artifactId,
    ]);
    await run(lifecycle.remove, ctx, { artifactId: home });
    await drain();
    expect(db.rows("artifactRows")).toEqual([]);
    const records = await run<Partial<Record<string, unknown[]>>>(
      apps.records,
      ctx,
      {
        artifactId: linked.artifactId,
        collections: ["members"],
      }
    );
    expect(records.members).toEqual([]);
  });

  test("only databases no other app uses are forgotten", async () => {
    const { db, ctx, threadId, scheduled } = await setup();
    const appId = await makeGym(ctx, threadId);
    const shop = await db.insert("databaseConnections", {
      organizationId: ORG,
      key: "shop",
      label: "Shop",
      kind: "postgres",
      connectedBy: "user_dana",
      connectedAt: 1,
    });
    // Point the app at it.
    const version = db
      .rows("artifactVersions")
      .find((row) => row.artifactId === appId);
    const definition = JSON.parse(
      (version?.content as { definition: string } | undefined)?.definition ??
        "{}"
    );
    definition.databases = { shop: { label: "Shop" } };
    await db.patch("artifactVersions", version?._id as string, {
      content: { kind: "app", definition: JSON.stringify(definition) },
    });
    const summary = await run<{
      databases: { _id: string; usedElsewhere: boolean }[];
    }>(lifecycle.summary, ctx, { artifactId: appId });
    expect(summary.databases).toEqual([
      expect.objectContaining({ _id: shop, usedElsewhere: false }),
    ]);
    await run(lifecycle.remove, ctx, {
      artifactId: appId,
      forgetDatabases: [shop],
    });
    const forget = scheduled.find(
      (item) => (item.args as { ids?: string[] }).ids !== undefined
    );
    expect(forget?.args).toEqual({ organizationId: ORG, ids: [shop] });
  });

  test("someone outside the workspace can't delete, archive or export", async () => {
    const { ctx, threadId } = await setup();
    const appId = await makeGym(ctx, threadId);
    const { db: otherDb } = await setup();
    const strangerCtx = {
      db: otherDb,
      scheduler: ctx.scheduler,
    };
    await expect(
      run(lifecycle.remove, strangerCtx, { artifactId: appId })
    ).rejects.toThrow();
    await expect(
      run(lifecycle.archive, strangerCtx, { artifactId: appId })
    ).rejects.toThrow();
  });
});

describe("export", () => {
  test("pages through every own record with its collection", async () => {
    const { db, ctx, threadId } = await setup();
    const appId = await makeGym(ctx, threadId);
    await bulkRecords(db, appId, 30);
    const seen: { collection: string }[] = [];
    let cursor: string | null = null;
    let done = false;
    while (!done) {
      const page: {
        continueCursor: string;
        isDone: boolean;
        page: { collection: string }[];
        // biome-ignore lint/performance/noAwaitInLoops: pages in order.
      } = await run(lifecycle.exportPage, ctx, {
        artifactId: appId,
        paginationOpts: { cursor, numItems: 10 },
      });
      seen.push(...page.page);
      cursor = page.continueCursor;
      done = page.isDone;
    }
    expect(seen).toHaveLength(30 + sampleMembers(TODAY).length);
    expect(new Set(seen.map((row) => row.collection))).toEqual(
      new Set(["members"])
    );
  });
});

describe("agents", () => {
  test("no agent tool deletes or archives an app", async () => {
    const { HANDOFF_TOOLS } = await import("../convex/handoffTools/index");
    const { artifactToolSchemas } = await import("../convex/artifactToolKit");
    const names = [
      ...HANDOFF_TOOLS.map((tool) => tool.name),
      ...Object.keys(artifactToolSchemas),
    ];
    expect(names).toContain("update_app");
    expect(names.filter((name) => APP_REMOVING_TOOL.test(name))).toEqual([]);
    // Nor does any tool name anywhere in the backend.
    const quoted = readdirSync(CONVEX_DIR, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith(".ts") && !file.includes("_generated"))
      .flatMap(
        (file) =>
          readFileSync(`${CONVEX_DIR}${file}`, "utf8").match(QUOTED_TOOL) ?? []
      );
    expect(quoted).toEqual([]);
  });
});
