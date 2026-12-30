import { describe, expect, mock, test } from "bun:test";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";

// Managing an app in the web app: what Export writes (CSV per collection,
// JSON of everything), the delete confirmation's words, and the states a
// chat or link shows for an app that was deleted or archived since.

const real = await import("../src/lib/app-lifecycle.ts");
let gone: ReturnType<typeof real.useAppGone> = null;
mock.module("../src/lib/app-lifecycle.ts", () => ({
  ...real,
  useAppGone: () => gone,
}));
const realConvex = await import("convex/react");
mock.module("convex/react", () => ({
  ...realConvex,
  useMutation: () => () => Promise.resolve(null),
}));
const { appJson, collectionCsv, deleteLine, exportDownload, pausedLine } = real;
const { AppGoneState, ArchivedNotice } = await import(
  "../src/components/apps/app-lifecycle-menu.tsx"
);

const members = {
  name: "members",
  label: "Members",
  linked: false,
  fields: [
    { key: "name", label: "Name", type: "text" },
    { key: "paid", label: "Paid", type: "boolean" },
  ],
};
const shared = { name: "visits", label: "Visits", linked: true, fields: [] };
const records = [
  {
    _id: "r2",
    collection: "members",
    values: { name: "Lina, Jr.", paid: false },
    createdAt: Date.UTC(2026, 11, 2),
    updatedAt: Date.UTC(2026, 11, 3),
  },
  {
    _id: "r1",
    collection: "members",
    values: { name: "Omar", paid: true, note: "VIP" },
    createdAt: Date.UTC(2026, 11, 1),
    updatedAt: Date.UTC(2026, 11, 1),
  },
];

/** Renders inside a router (Go to Apps is a link). */
const html = async (node: ReactNode): Promise<string> => {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => node }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  const stream = await renderToReadableStream(
    <RouterProvider router={router} />
  );
  await stream.allReady;
  return await new Response(stream).text();
};

describe("export", () => {
  test("CSV: the collection's fields, extra keys after, oldest first, with dates", () => {
    const csv = collectionCsv(members, records);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\n");
    expect(lines[0]).toBe("Name,Paid,note,Created,Updated");
    expect(lines[1]).toStartWith("Omar,");
    expect(lines[1]).toContain("VIP");
    expect(lines[2]).toStartWith('"Lina, Jr."');
    expect(lines[2]).toContain("2026-12-02T00:00:00.000Z");
  });

  test("JSON: every own collection, records with ids and dates", () => {
    const parsed = JSON.parse(
      appJson({
        appId: "artifacts:1",
        title: "Gym",
        collections: [members, shared],
        records,
        exportedAt: Date.UTC(2026, 11, 30),
      })
    );
    expect(parsed.app).toBe("Gym");
    expect(Object.keys(parsed.collections)).toEqual(["members"]);
    expect(parsed.collections.members[0]).toMatchObject({
      id: "r2",
      name: "Lina, Jr.",
    });
  });

  test("file names: one collection is the app's name; several add the collection", () => {
    const one = exportDownload({
      appId: "a",
      title: "Gym: members",
      collections: [members],
      records,
      format: "csv",
    });
    expect(one.name).toBe("Gym  members.csv");
    const several = exportDownload({
      appId: "a",
      title: "Gym",
      collections: [members, { ...members, name: "staff", label: "Staff" }],
      collection: "staff",
      records,
      format: "csv",
    });
    expect(several.name).toBe("Gym - Staff.csv");
    expect(several.data.split("\n")).toHaveLength(1);
    expect(
      exportDownload({
        appId: "a",
        title: "Gym",
        collections: [members],
        records,
        format: "json",
      }).mime
    ).toBe("application/json");
  });
});

describe("delete words", () => {
  test("names how much goes, and which routines pause", () => {
    expect(deleteLine(0, 1)).toContain("no records");
    expect(deleteLine(1234, 3)).toContain("1,234 records and 3 versions");
    expect(deleteLine(1, 1)).toContain("1 record and 1 version");
    expect(pausedLine([])).toBeNull();
    expect(pausedLine(["Welcome"])).toBe(
      "This routine works with it and will be paused: Welcome."
    );
    expect(pausedLine(["a", "b", "c", "d", "e"])).toContain("and 2 more");
  });
});

describe("an app that's gone", () => {
  test("a deleted app says so, by whom and when, instead of crashing", async () => {
    gone = {
      status: "deleted",
      title: "Iron House",
      deletedAt: Date.UTC(2026, 11, 29),
      byYou: true,
    };
    const out = await html(
      <AppGoneState artifactId="artifacts:9" fallback={<p>fallback</p>} />
    );
    expect(out).toContain("Iron House was deleted");
    expect(out).toContain("You deleted it");
    expect(out).toContain('href="/apps"');
    expect(out).not.toContain("fallback");
  });

  test("anything else shows the fallback", async () => {
    gone = null;
    const out = await html(
      <AppGoneState artifactId="artifacts:9" fallback={<p>fallback</p>} />
    );
    expect(out).toContain("fallback");
  });

  test("an archived app's page offers Restore", async () => {
    gone = { status: "archived", title: "Iron House" };
    const out = await html(
      <ArchivedNotice
        app={{ _id: "artifacts:9" as never, title: "Iron House" }}
      />
    );
    expect(out).toContain("This app is archived");
    expect(out).toContain("Restore");
    gone = null;
    expect(
      await html(
        <ArchivedNotice
          app={{ _id: "artifacts:9" as never, title: "Iron House" }}
        />
      )
    ).toBe("");
  });
});
