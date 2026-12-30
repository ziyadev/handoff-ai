import { describe, expect, mock, test } from "bun:test";
import {
  computerRows,
  evaluateSources,
  formatValue,
  holds,
  matches,
} from "../convex/appData";
import {
  appDefinitionSchema,
  applyPatch,
  checkApp,
  collectionOf,
  formToApp,
  parseAppJson,
} from "../convex/appModel";
import { normalizeFields } from "../convex/artifactModel";
import { FakeDb } from "./fake-db";
import {
  DRAFT_PROMPT,
  gymApp,
  gymRedesign,
  kioskApp,
  laptopApp,
  ordersApp,
  sampleMembers,
  studioApp,
  studioEdits,
} from "./fixtures/apps";

// Apps (appModel.ts, appData.ts, apps.ts): definitions checked in code
// (schema plus cross-references), patches, forms read as apps, sources
// worked out from records and computer readings, and the agent and
// person sides: create_app, update_app, write_app_records, the records
// query, an ask_agent button and a collection shared between apps.

const ORG = "org_1";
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
const wakes: { threadId: string; event: { kind: string; text: string } }[] = [];
mock.module("../convex/orchestratorWake", () => ({
  wakeOrchestrator: (
    _ctx: unknown,
    threadId: string,
    event: { kind: string; text: string }
  ) => {
    wakes.push({ threadId, event });
    return Promise.resolve("event_1");
  },
}));

const artifacts = await import("../convex/artifacts");
const apps = await import("../convex/apps");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
const run = <T>(fn: unknown, ctx: unknown, args: unknown) =>
  (fn as { _handler: Handler })._handler(ctx, args) as Promise<T>;

const TODAY = "2026-12-29";

const errorOf = (raw: unknown): string => {
  const result = checkApp(raw);
  return result.ok ? "" : result.error;
};

describe("app definitions", () => {
  test("the example apps are valid", () => {
    for (const app of [gymApp, laptopApp, ordersApp, kioskApp("artifacts:1")]) {
      expect(errorOf(app)).toBe("");
    }
  });

  test("name, description, an icon from the set and an accent are required", () => {
    expect(errorOf({ ...gymApp, icon: "unicorn" })).toContain("icon");
    expect(errorOf({ ...gymApp, accent: "#ff0000" })).toContain("accent");
    const { description: _gone, ...noDescription } = gymApp;
    expect(errorOf(noDescription)).toContain("description");
  });

  test("references are checked: sources, components, actions, fields", () => {
    const broken = structuredClone(gymApp) as typeof gymApp & {
      components: Record<string, unknown>;
    };
    broken.components.members_table = {
      ...gymApp.components.members_table,
      source: "nobody",
    };
    expect(errorOf(broken)).toContain("nobody");

    const missingChild = structuredClone(gymApp);
    missingChild.pages[0]?.children.push("ghost");
    expect(errorOf(missingChild)).toContain("ghost");

    const badField = structuredClone(gymApp);
    badField.components.members_table.columns.push({ field: "shoe_size" });
    expect(errorOf(badField)).toContain("shoe_size");

    const inlineAsk = structuredClone(gymApp) as Record<string, unknown> & {
      components: Record<string, unknown>;
    };
    inlineAsk.components.draft_button = {
      type: "button",
      label: "Ask",
      action: { kind: "ask_agent", prompt: "Do anything" },
    };
    expect(errorOf(inlineAsk)).toContain("named");
  });

  test("a component has one parent and the tree has no cycles", () => {
    const twice = structuredClone(gymApp);
    twice.pages[1]?.children.push("stats");
    expect(errorOf(twice)).not.toBe("");
    const loop = structuredClone(gymApp) as typeof gymApp & {
      components: Record<string, { children?: string[] }>;
    };
    loop.components.stats.children.push("member_list");
    loop.components.member_list.children?.push("stats");
    expect(errorOf(loop)).not.toBe("");
  });

  test("a custom app is HTML plus the same identity and data", () => {
    const kiosk = kioskApp("artifacts:9");
    expect(appDefinitionSchema.safeParse(kiosk).success).toBe(true);
    expect(errorOf({ ...kiosk, html: "" })).toContain("html");
  });

  test("bad JSON says so instead of throwing", () => {
    expect(parseAppJson("{nope").ok).toBe(false);
  });
});

describe("patches", () => {
  test("the redesign patch changes layout and colours, keeps the rest", () => {
    const next = applyPatch(gymApp as never, gymRedesign);
    const checked = checkApp(next);
    expect(checked.ok).toBe(true);
    if (!checked.ok || checked.app.kind !== "spec") {
      return;
    }
    expect(checked.app.accent).toBe("teal");
    expect(checked.app.nav).toBe("sidebar");
    expect(checked.app.components.members_table).toBeUndefined();
    expect(checked.app.components.member_cards?.type).toBe("list");
    expect(checked.app.collections).toEqual(gymApp.collections as never);
  });

  test("a patch to a path that isn't there fails clearly", () => {
    expect(() =>
      applyPatch(gymApp as never, [
        { op: "replace", path: "/components/nothing/title", value: "x" },
      ])
    ).toThrow();
  });
});

describe("forms are apps", () => {
  test("a form reads as an app with an entries collection, form and table", () => {
    const fields = normalizeFields([
      { label: "Item", type: "text", required: true },
      { label: "Price", type: "money", currency: "USD" },
    ]);
    const app = formToApp({
      title: "Daily sales",
      fields,
      submitLabel: "Add sale",
    });
    expect(checkApp(app).ok).toBe(true);
    expect(collectionOf(app)?.name).toBe("entries");
    if (app.kind !== "spec") {
      throw new Error("expected a spec app");
    }
    expect(app.components.new_entry).toMatchObject({
      type: "form",
      collection: "entries",
      submit_label: "Add sale",
    });
    expect(app.components.entries).toMatchObject({
      type: "table",
      totals: true,
    });
  });
});

describe("sources", () => {
  const records = sampleMembers(TODAY).map((values, index) => ({
    _id: `m${index}`,
    createdAt: index,
    updatedAt: index,
    values,
  }));
  const inputs = { collections: { members: records }, computer: [] };

  test("derived status, filters, state-bound search and sort", () => {
    const sources = evaluateSources(
      gymApp as never,
      inputs,
      { search: "" },
      TODAY
    );
    expect(sources.all_members?.map((row) => row.status)).toEqual([
      "Due soon",
      "Active",
      "Expired",
      "Due soon",
      "Active",
    ]);
    expect(sources.due?.map((row) => row.name)).toEqual([
      "Yousef Karim",
      "Omar Haddad",
      "Sara Nasser",
    ]);
    const found = evaluateSources(
      gymApp as never,
      inputs,
      { search: "lin" },
      TODAY
    );
    expect(found.members?.map((row) => row.name)).toEqual(["Lina Saleh"]);
  });

  test("computer readings become rows for each view", () => {
    const snapshot = {
      time: 1,
      cpuPercent: 30,
      uptimeHours: 5,
      battery: { percent: 80, charging: false },
      memory: { used_gb: 8, total_gb: 16 },
      disks: [{ name: "Main disk", used_gb: 300, free_gb: 200, total_gb: 500 }],
      cores: [{ core: "CPU 1", percent: 20 }],
    };
    expect(computerRows("now", [snapshot])[0]).toMatchObject({
      battery_percent: 80,
      cpu_percent: 30,
      memory_percent: 50,
      storage_percent: 60,
    });
    expect(computerRows("history", [snapshot, snapshot])).toHaveLength(2);
    expect(computerRows("disks", [snapshot])[0]).toMatchObject({ percent: 60 });
    expect(computerRows("cores", [snapshot])).toEqual([
      { core: "CPU 1", percent: 20 },
    ]);
  });

  test("conditions and formats", () => {
    expect(holds("2026-12-30", "lte", "2027-01-05")).toBe(true);
    expect(holds(null, "empty", null)).toBe(true);
    expect(
      matches(
        { name: "Omar" },
        [{ field: "name", op: "contains", value: "om" }],
        {
          sources: {},
          state: {},
          today: TODAY,
        }
      )
    ).toBe(true);
    expect(formatValue(32.5, "money", { today: TODAY, currency: "USD" })).toBe(
      "$32.50"
    );
    expect(formatValue("2026-12-31", "relative_date", { today: TODAY })).toBe(
      "In 2 days"
    );
    expect(formatValue(41.26, "percent", { today: TODAY })).toBe("41.3%");
  });
});

const setup = async () => {
  const db = new FakeDb();
  const ctx = { db };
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
  return { db, ctx, threadId };
};

const createApp = async (
  ctx: unknown,
  threadId: string,
  app: { name: string }
): Promise<string> => {
  const made = await run<{ artifactId: string }>(
    artifacts.createForAgent,
    ctx,
    {
      actor: { threadId },
      title: app.name,
      content: { kind: "app", definition: JSON.stringify(app) },
    }
  );
  return made.artifactId;
};

describe("apps in the workspace", () => {
  test("build, use, ask the agent, redesign: records stay", async () => {
    const { db, ctx, threadId } = await setup();
    const appId = await createApp(ctx, threadId, gymApp);
    const [stored] = db.rows("artifacts");
    expect(stored?.kind).toBe("app");
    expect(stored?.app).toEqual({
      kind: "spec",
      description: gymApp.description,
      icon: "dumbbell",
      accent: "orange",
    });

    for (const values of sampleMembers(TODAY)) {
      // biome-ignore lint/performance/noAwaitInLoops: in order.
      await run(artifacts.addRow, ctx, {
        artifactId: appId,
        collection: "members",
        values,
      });
    }
    await expect(
      run(artifacts.addRow, ctx, {
        artifactId: appId,
        collection: "members",
        values: { name: "No plan" },
      })
    ).rejects.toThrow();
    const records = await run<
      Record<string, { _id: string; values: Record<string, unknown> }[]>
    >(apps.records, ctx, {
      artifactId: appId,
      collections: ["members", "messages"],
    });
    expect(records.members).toHaveLength(5);
    expect(records.messages).toEqual([]);

    const { due } = evaluateSources(
      gymApp as never,
      { collections: { members: records.members as never }, computer: [] },
      {},
      TODAY
    );
    const asked = await run<{ message: string }>(apps.runAction, ctx, {
      artifactId: appId,
      action: "draft_renewals",
      recordIds: due?.map((row) => String(row._id)),
    });
    expect(asked.message).toBe("Asked. The drafts will show up below.");
    const wake = wakes.at(-1)?.event;
    expect(wake?.kind).toBe("app-action");
    expect(wake?.text).toContain(DRAFT_PROMPT);
    expect(wake?.text).toContain("Omar Haddad");
    expect(wake?.text).toContain('"messages" collection');
    await expect(
      run(apps.runAction, ctx, { artifactId: appId, action: "rm_rf" })
    ).rejects.toThrow();

    const wrote = await run<{ added: string[] }>(
      apps.writeRecordsForAgent,
      ctx,
      {
        actor: { threadId },
        artifactId: appId,
        collection: "messages",
        add: [
          { member: "Omar Haddad", message: "مرحبا عمر، اشتراكك يتجدد قريبا" },
        ],
      }
    );
    expect(wrote.added).toHaveLength(1);

    const patched = await run<{ artifactId: string }>(
      apps.updateAppForAgent,
      ctx,
      {
        actor: { threadId },
        artifactId: appId,
        patch: JSON.stringify(gymRedesign),
        note: "Teal, sidebar, member cards",
      }
    );
    expect(patched.artifactId).toBe(appId as never);
    expect(db.rows("artifacts")[0]?.app?.accent).toBe("teal");
    expect(db.rows("artifacts")[0]?.latestVersion).toBe(2);
    expect(db.rows("artifactRows")).toHaveLength(6);

    await expect(
      run(apps.updateAppForAgent, ctx, {
        actor: { threadId },
        artifactId: appId,
        patch: JSON.stringify([
          { op: "replace", path: "/icon", value: "unicorn" },
        ]),
      })
    ).rejects.toThrow("isn't valid");
  });

  test("a custom kiosk shares the gym's members and checks them in", async () => {
    const { db, ctx, threadId } = await setup();
    const gymId = await createApp(ctx, threadId, gymApp);
    await run(artifacts.addRow, ctx, {
      artifactId: gymId,
      collection: "members",
      values: sampleMembers(TODAY)[0],
    });
    const kiosk = kioskApp(gymId);
    // Fields are copied from the gym, whatever the agent wrote.
    kiosk.collections.members.fields = [
      { key: "name", label: "Name", type: "text", required: true },
    ];
    const kioskId = await createApp(ctx, threadId, kiosk);
    const shared = await run<Record<string, { _id: string }[]>>(
      apps.records,
      ctx,
      {
        artifactId: kioskId,
        collections: ["members"],
      }
    );
    expect(shared.members).toHaveLength(1);
    const memberId = shared.members[0]?._id ?? "";
    await run(artifacts.updateRow, ctx, {
      rowId: memberId,
      values: { visits: 15, last_visit: TODAY },
    });
    const [row] = db.rows("artifactRows");
    expect(row?.values.visits).toBe(15);
    expect(row?.artifactId).toBe(gymId as never);
    await run(artifacts.addRow, ctx, {
      artifactId: kioskId,
      collection: "members",
      values: { name: "Walk-in", plan: "Monthly", renews: TODAY },
    });
    expect(
      db.rows("artifactRows").every((each) => each.artifactId === gymId)
    ).toBe(true);
    await expect(
      createApp(ctx, threadId, kioskApp("artifacts:404"))
    ).rejects.toThrow();
  });

  test("a multi-file app: one file edited at a time, each a version", async () => {
    const { db, ctx, threadId } = await setup();
    const appId = await createApp(ctx, threadId, studioApp);
    await run(apps.updateAppForAgent, ctx, {
      actor: { threadId },
      artifactId: appId,
      files: JSON.stringify(studioEdits),
      note: "Renamed and recoloured",
    });
    const versions = db.rows("artifactVersions");
    expect(versions.map((each) => each.version)).toEqual([1, 2]);
    const definitionOf = (index: number) => {
      const content = versions[index]?.content;
      return JSON.parse(
        content?.kind === "app" ? content.definition : "{}"
      ) as { files: Record<string, string> };
    };
    expect(definitionOf(1).files["js/nav.js"]).toContain("Pulse Studio Nine");
    expect(definitionOf(1).files["index.html"]).toBe(
      studioApp.files["index.html"]
    );
    // The first version is kept as it was, for the version picker.
    expect(definitionOf(0).files["js/nav.js"]).not.toContain("Nine");
    const read = await run<string>(artifacts.readForAgent, ctx, {
      actor: { threadId },
      artifactId: appId,
    });
    expect(read).toContain("Files: index.html (");
    expect(read).toContain("js/nav.js (");

    await expect(
      run(apps.updateAppForAgent, ctx, {
        actor: { threadId },
        artifactId: appId,
        files: JSON.stringify([
          { op: "edit", path: "js/nav.js", find: "missing", replace: "x" },
        ]),
      })
    ).rejects.toThrow("the text to find isn't in js/nav.js");
    await expect(
      run(apps.updateAppForAgent, ctx, {
        actor: { threadId },
        artifactId: appId,
        files: JSON.stringify([
          { op: "write", path: "big.js", content: "x".repeat(200_001) },
        ]),
      })
    ).rejects.toThrow("at most 200,000 in one file");
    const gymId = await createApp(ctx, threadId, gymApp);
    await expect(
      run(apps.updateAppForAgent, ctx, {
        actor: { threadId },
        artifactId: gymId,
        files: JSON.stringify([{ op: "delete", path: "index.html" }]),
      })
    ).rejects.toThrow("File edits are for a custom component");
  });

  test("forms made before apps migrate to app definitions", async () => {
    const { db, ctx, threadId } = await setup();
    await run(artifacts.createForAgent, ctx, {
      actor: { threadId },
      title: "Daily sales",
      content: {
        kind: "form",
        fields: normalizeFields([{ label: "Item", type: "text" }]),
      },
    });
    // New forms are stored as apps already.
    expect(db.rows("artifacts")[0]?.kind).toBe("app");
    const [version] = db.rows("artifactVersions");
    expect(version?.content.kind).toBe("app");
  });
});
