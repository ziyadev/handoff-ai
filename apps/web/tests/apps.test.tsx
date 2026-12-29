import { describe, expect, test } from "bun:test";
import type { StoredRecord } from "@handoff/backend/convex/appData";
import type { CustomApp, SpecApp } from "@handoff/backend/convex/appModel";
import { applyPatch, checkApp } from "@handoff/backend/convex/appModel";
import {
  gymApp,
  gymRedesign,
  kioskApp,
  laptopApp,
  ordersApp,
  sampleMembers,
  studioApp,
} from "@handoff/backend/tests/fixtures/apps";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { niceMax, uniqueKeys } from "../src/components/apps/app-chart.tsx";
import { APP_ICON_GLYPHS } from "../src/components/apps/app-icon.tsx";
import type { AppHandlers } from "../src/components/apps/app-runtime.tsx";
import { AppProblem, SpecAppView } from "../src/components/apps/app-view.tsx";
import {
  answerBridge,
  pageOfLink,
  pageToShow,
} from "../src/components/apps/custom-app-frame.tsx";
import { accentStyle } from "../src/lib/apps.ts";
import { PAGE_CSP } from "../src/lib/artifacts.ts";
import { customAppSrcDoc, KIT_CSS } from "../src/lib/custom-app.ts";
import {
  APP_FILES_CSP,
  customAppPageDoc,
  fileDataUrl,
  importMapOf,
  inlineCss,
  inlinePage,
  rewriteModule,
} from "../src/lib/custom-app-files.ts";

// Apps in the web app: a spec app drawn from its definition (pages,
// components, data, accent), its redesign, the laptop dashboard and the
// multi-page orders app; a custom app's frame document and bridge; and a
// definition that can't be drawn.

const TODAY = "2026-12-29";

const specOf = (raw: unknown): SpecApp => {
  const checked = checkApp(raw);
  if (!checked.ok || checked.app.kind !== "spec") {
    throw new Error(checked.ok ? "not a spec app" : checked.error);
  }
  return checked.app;
};

const members: StoredRecord[] = sampleMembers(TODAY).map((values, index) => ({
  _id: `artifactRows:${index}`,
  createdAt: index,
  updatedAt: index,
  values,
}));

const calls: string[] = [];
const handlers: AppHandlers = {
  addRecord: (collection) => {
    calls.push(`add ${collection}`);
    return Promise.resolve();
  },
  updateRecord: (id) => {
    calls.push(`update ${id}`);
    return Promise.resolve();
  },
  deleteRecords: (ids) => {
    calls.push(`delete ${ids.join(",")}`);
    return Promise.resolve();
  },
  ask: (action, input) => {
    calls.push(`ask ${action} ${input.recordIds.length}`);
    return Promise.resolve("Asked.");
  },
  refresh: (source) => {
    calls.push(`refresh ${source}`);
    return Promise.resolve();
  },
  openUrl: () => Promise.resolve(),
};

const renderAll = async (node: ReactNode): Promise<string> => {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return await new Response(stream).text();
};

const draw = async (
  app: SpecApp,
  collections: Record<string, StoredRecord[]>,
  initialPage?: string
) =>
  await renderAll(
    <SpecAppView
      app={app}
      handlers={handlers}
      inputs={{ collections, computer: [] }}
      today={TODAY}
      {...(initialPage ? { initialPage } : {})}
    />
  );

describe("spec apps", () => {
  test("the gym app: header, page tabs, stats and the members table", async () => {
    const html = await draw(specOf(gymApp), { members, messages: [] });
    expect(html).toContain("Iron House Members");
    expect(html).toContain("Members, renewals and who&#x27;s due");
    expect(html).toContain('aria-label="App pages"');
    expect(html).toContain("Who&#x27;s due");
    expect(html).toContain('data-stat="Members"');
    expect(html).toContain("Omar Haddad");
    expect(html).toContain("Due soon");
    expect(html).toContain("Expired");
    expect(html).toContain("--brand:var(--orange)");
  });

  test("who's due: the list, the agent button and the drafts table", async () => {
    const html = await draw(specOf(gymApp), { members, messages: [] }, "due");
    expect(html).toContain("Draft Arabic renewal messages");
    expect(html).toContain("Yousef Karim");
    expect(html).not.toContain("Lina Saleh");
    expect(html).toContain("No drafts yet.");
  });

  test("the sign-up page is a form over the members collection", async () => {
    const html = await draw(specOf(gymApp), { members: [] }, "signup");
    expect(html).toContain('aria-label="New member"');
    expect(html).toContain("Renews on");
    expect(html).toContain("Sign up");
  });

  test("the redesign: teal, a sidebar, member cards instead of the table", async () => {
    const next = specOf(applyPatch(gymApp as never, gymRedesign));
    const html = await draw(next, { members, messages: [] });
    expect(html).toContain("--brand:var(--teal)");
    expect(html).not.toContain("<table");
    expect(html).toContain("Omar Haddad");
    expect(html).toContain('aria-current="page"');
  });

  test("the laptop dashboard says where computer data comes from", async () => {
    const html = await renderAll(
      <SpecAppView
        app={specOf(laptopApp)}
        computerMessage="Open this app in the Handoff desktop app to see your computer."
        handlers={handlers}
        inputs={{
          collections: {},
          computer: [
            {
              time: 1_767_000_000_000,
              cpuPercent: 31,
              uptimeHours: 4,
              battery: { percent: 82, charging: true },
              memory: { used_gb: 9, total_gb: 16 },
              disks: [
                {
                  name: "Main disk",
                  used_gb: 310,
                  free_gb: 190,
                  total_gb: 500,
                },
              ],
              cores: [
                { core: "CPU 1", percent: 20 },
                { core: "CPU 2", percent: 42 },
              ],
            },
          ],
        }}
        today={TODAY}
      />
    );
    expect(html).toContain("82%");
    expect(html).toContain("31%");
    expect(html).toContain('data-chart="line"');
    expect(html).toContain('data-chart="bar"');
    expect(html).toContain("CPU and memory");
  });

  test("the orders app: a filter, totals, and a detail page waiting for a pick", async () => {
    const orders: StoredRecord[] = [
      {
        _id: "artifactRows:o1",
        createdAt: 1,
        updatedAt: 1,
        values: {
          customer: "Maya",
          item: "Lemon cake",
          amount: 42,
          status: "New",
          due: TODAY,
        },
      },
      {
        _id: "artifactRows:o2",
        createdAt: 2,
        updatedAt: 2,
        values: {
          customer: "Ali",
          item: "Date cake",
          amount: 30.5,
          status: "Ready",
          due: TODAY,
        },
      },
    ];
    const board = await draw(specOf(ordersApp), { orders });
    expect(board).toContain("$72.50");
    expect(board).toContain("Lemon cake");
    const detail = await draw(specOf(ordersApp), { orders }, "detail");
    expect(detail).toContain("Pick an order on the Orders page");
    expect(detail).not.toContain("Mark ready");
  });

  test("a definition that can't be drawn says why", async () => {
    const html = await renderAll(<AppProblem message="pages: Required" />);
    expect(html).toContain("This app can&#x27;t be shown");
    expect(html).toContain("pages: Required");
    expect(html).toContain('role="alert"');
  });

  test("helpers: accents, icons, chart axes and keys", () => {
    expect(accentStyle("brand")).toEqual({});
    expect(accentStyle("green")).toMatchObject({ "--brand": "var(--green)" });
    expect(Object.keys(APP_ICON_GLYPHS)).toContain("dumbbell");
    expect(niceMax(87)).toBe(100);
    expect(niceMax(250)).toBe(400);
    expect(niceMax(0)).toBe(1);
    expect(niceMax(1234)).toBe(2000);
    expect(uniqueKeys(["Mon", "Mon", "Tue"])).toEqual(["Mon", "Mon 2", "Tue"]);
  });
});

describe("custom apps", () => {
  const kiosk = checkApp(kioskApp("artifacts:7"));
  const app = (kiosk.ok ? kiosk.app : null) as CustomApp;

  test("the frame document: policy first, theme, kit, bridge, then the app", () => {
    const doc = customAppSrcDoc(app.html ?? "", { "--brand": "red" }, "dark");
    expect(
      doc.startsWith(
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}">`
      )
    ).toBe(true);
    expect(doc).toContain(":root{--brand:red}");
    expect(doc).toContain(KIT_CSS);
    expect(doc).toContain("window.handoff=");
    expect(doc).toContain("Type your name");
    expect(doc.indexOf("window.handoff=")).toBeLessThan(
      doc.indexOf("Type your name")
    );
    expect(
      customAppSrcDoc(
        "<p>x</p>",
        { "--brand": "red;}</style><script>" },
        "light"
      )
    ).not.toContain("red;}");
  });

  test("the bridge answers from the app's own collections and actions only", async () => {
    const deps = {
      app,
      handlers,
      inputs: { collections: { members }, computer: [] },
      today: TODAY,
    };
    const listed = (await answerBridge(deps, "records.list", {
      collection: "members",
    })) as { _id: string; name: string }[];
    expect(listed).toHaveLength(5);
    expect(listed[0]?.name).toBe("Omar Haddad");
    await answerBridge(deps, "records.update", {
      collection: "members",
      id: "artifactRows:0",
      values: { visits: 15 },
    });
    expect(calls).toContain("update artifactRows:0");
    await expect(
      answerBridge(deps, "records.update", {
        collection: "members",
        id: "artifactRows:elsewhere",
        values: {},
      })
    ).rejects.toThrow("No record");
    await expect(
      answerBridge(deps, "records.list", { collection: "payroll" })
    ).rejects.toThrow("no collection");
    await expect(
      answerBridge(deps, "run", { action: "anything" })
    ).rejects.toThrow("no agent action");
    await expect(answerBridge(deps, "fetch", {})).rejects.toThrow("Unknown");
  });
});

describe("multi-file custom apps", () => {
  const { files } = studioApp;
  const home = { path: "index.html", search: "", hash: "" };

  test("a page's document: policy, theme, import map, bridge, then the page", () => {
    const doc = customAppPageDoc(files, home, { "--brand": "red" }, "light");
    expect(
      doc.startsWith(
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="${APP_FILES_CSP}">`
      )
    ).toBe(true);
    expect(APP_FILES_CSP).toContain("connect-src 'none'");
    expect(APP_FILES_CSP).toContain("script-src 'unsafe-inline' data:");
    expect(APP_FILES_CSP).not.toContain("http");
    expect(doc).toContain('<script type="importmap">');
    expect(doc).toContain('"path":"index.html"');
    expect(doc).toContain('navigate:(href)=>call("navigate"');
    expect(doc.indexOf("importmap")).toBeLessThan(doc.indexOf("Good morning"));
    // Nothing is left pointing at a file to fetch.
    expect(doc).not.toContain('href="css/app.css"');
    expect(doc).toContain('<style data-file="css/app.css">');
    expect(doc).toContain('from "@app/js/data.js"');
    expect(doc).toContain('from "@app/js/nav.js"');
  });

  test("stylesheets are inlined, imports and url()s resolved", () => {
    const css = inlineCss(files["css/app.css"], "css/app.css", files);
    expect(css).toContain("--studio-accent: #7c3aed");
    expect(css).not.toContain("@import");
    expect(
      inlineCss(
        '.a{background:url("../img/logo.svg")} .b{background:url(https://x.test/a.png)}',
        "css/x.css",
        files
      )
    ).toBe(
      `.a{background:url("${fileDataUrl("img/logo.svg", files["img/logo.svg"])}")} .b{background:url(https://x.test/a.png)}`
    );
    // An import cycle stops instead of looping.
    const loop = {
      "a.css": '@import "b.css"; .a{}',
      "b.css": '@import "a.css"; .b{}',
    };
    expect(inlineCss(loop["a.css"], "a.css", loop)).toContain(".b{}");
  });

  test("modules import each other through the import map", () => {
    expect(rewriteModule(files["js/data.js"], "js/data.js", files)).toContain(
      'import { BRAND } from "@app/js/nav.js";'
    );
    expect(
      rewriteModule(
        'import x from "lodash"; import y from "./missing.js"; const z = await import("./nav.js");',
        "js/a.js",
        files
      )
    ).toBe(
      'import x from "lodash"; import y from "./missing.js"; const z = await import("@app/js/nav.js");'
    );
    const map = importMapOf(files);
    expect(Object.keys(map).sort()).toEqual([
      "@app/js/data.js",
      "@app/js/nav.js",
    ]);
    expect(map["@app/js/data.js"]).toStartWith(
      "data:text/javascript;charset=utf-8,"
    );
    expect(decodeURIComponent(String(map["@app/js/data.js"]))).toContain(
      '"@app/js/nav.js"'
    );
  });

  test("pages in folders resolve against their own folder", () => {
    const about = inlinePage(
      files["pages/about.html"],
      "pages/about.html",
      files
    );
    expect(about).toContain('<style data-file="css/app.css">');
    expect(about).toContain(
      `src="${fileDataUrl("img/logo.svg", files["img/logo.svg"])}"`
    );
    expect(about).toContain('from "@app/js/nav.js"');
    // Links stay as written: the frame asks Handoff to navigate.
    expect(about).toContain('href="../index.html"');
  });

  test("classic scripts are inlined safely; outside references are left", () => {
    const site = {
      "index.html":
        '<script src="a.js"></script><script src="https://cdn.test/x.js"></script><img src="https://x.test/p.png"><link rel="stylesheet" href="nope.css">',
      "a.js": 'console.log("</script>")',
    };
    const page = inlinePage(site["index.html"], "index.html", site);
    expect(page).toContain('<script>console.log("<\\/script>")</script>');
    expect(page).toContain('<script src="https://cdn.test/x.js"></script>');
    expect(page).toContain('<img src="https://x.test/p.png">');
    expect(page).toContain('href="nope.css"');
  });

  test("navigation goes to the app's pages only", () => {
    expect(pageOfLink(files, "index.html", "classes.html").path).toBe(
      "classes.html"
    );
    expect(pageOfLink(files, "classes.html", "pages/about.html#team")).toEqual({
      path: "pages/about.html",
      search: "",
      hash: "#team",
    });
    expect(pageOfLink(files, "pages/about.html", "/classes.html").path).toBe(
      "classes.html"
    );
    expect(() => pageOfLink(files, "index.html", "js/nav.js")).toThrow(
      "no page"
    );
    expect(() => pageOfLink(files, "index.html", "missing.html")).toThrow(
      "no page"
    );
    expect(() =>
      pageOfLink(files, "index.html", "https://example.com")
    ).toThrow("no page");
    // A page that an edit removed falls back to the entry.
    expect(
      pageToShow(files, "index.html", {
        path: "gone.html",
        search: "",
        hash: "",
      }).path
    ).toBe("index.html");
  });

  test("the bridge navigates multi-file apps and refuses for one-page apps", async () => {
    const base = {
      app: studioApp as unknown as CustomApp,
      handlers,
      inputs: { collections: {}, computer: [] },
      today: TODAY,
    };
    await expect(
      answerBridge(base, "navigate", { href: "classes.html" })
    ).rejects.toThrow("one page");
    const went: string[] = [];
    const deps = {
      ...base,
      navigate: (href: string) => {
        went.push(href);
        return href;
      },
      back: () => false,
    };
    expect(await answerBridge(deps, "navigate", { href: "classes.html" })).toBe(
      "classes.html"
    );
    expect(went).toEqual(["classes.html"]);
    expect(await answerBridge(deps, "back", {})).toBe(false);
  });
});
