import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  companyDomain,
  fetchImage,
  fetchSiteIcon,
  githubImageHost,
  iconLinks,
  isPublicHostname,
  MAX_FETCHED_IMAGE_BYTES,
  safeUrl,
  sameSite,
  sniffImage,
} from "../convex/imageFetch";
import {
  canReplacePicture,
  deleteLogoRows,
  findLogoRows,
  getAvatarUrl,
} from "../convex/profile";
import { FakeDb } from "./fake-db";

// Profile photos and workspace logos found on the web. No request leaves the
// machine: `fetch` answers from `routes`.

const png = (edge = 180, size = 64): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, edge);
  view.setUint32(20, edge);
  return bytes;
};

const text = (value: string) => new TextEncoder().encode(value);
const redirect = (location: string) =>
  new Response(null, { status: 302, headers: { location } });

const realFetch = globalThis.fetch;
let routes: Record<string, () => Response>;
let asked: string[];

beforeEach(() => {
  routes = {};
  asked = [];
  globalThis.fetch = mock((input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    return Promise.resolve(
      routes[url]?.() ?? new Response("no", { status: 404 })
    );
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("hosts", () => {
  test("only public DNS names pass", () => {
    for (const host of [
      "acme.com",
      "www.acme.co.uk",
      "xn--bcher-kva.example.org",
    ]) {
      expect(isPublicHostname(host)).toBe(true);
    }
    for (const host of [
      "localhost",
      "127.0.0.1",
      "169.254.169.254",
      "[::1]",
      "intranet",
      "db.internal",
      "printer.local",
      "app.localhost",
      "a..com",
      "acme.com.",
      "",
    ]) {
      expect(isPublicHostname(host)).toBe(false);
    }
  });

  test("urls need https, the default port and no credentials", () => {
    const allow = sameSite("acme.com");
    expect(safeUrl("https://www.acme.com/a.png", allow)?.hostname).toBe(
      "www.acme.com"
    );
    for (const url of [
      "http://acme.com/",
      "https://acme.com:8443/",
      "https://user:pass@acme.com/",
      "https://evilacme.com/",
      "https://acme.com.evil.io/",
      "https://2130706433/",
      "data:image/png;base64,AA",
      "file:///etc/passwd",
    ]) {
      expect(safeUrl(url, allow)).toBeNull();
    }
  });

  test("free mail and internal domains are not companies", () => {
    expect(companyDomain("dana@Acme.com")).toBe("acme.com");
    for (const email of [
      "dana@gmail.com",
      "dana@yahoo.co.uk",
      "dana@localhost",
      "dana@10.0.0.1",
      "dana@example.test",
      "not an address",
    ]) {
      expect(companyDomain(email)).toBeNull();
    }
  });
});

describe("files", () => {
  test("types come from magic bytes; svg and html are refused", () => {
    expect(sniffImage(png())).toBe("image/png");
    expect(sniffImage(png(16))).toBeNull();
    expect(sniffImage(png(20_000))).toBeNull();
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      "image/jpeg"
    );
    expect(sniffImage(text("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(new Uint8Array([0, 0, 1, 0, 1, 0, 48, 48]))).toBe(
      "image/x-icon"
    );
    expect(sniffImage(new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16]))).toBeNull();
    expect(
      sniffImage(text("<svg xmlns='http://www.w3.org/2000/svg'/>"))
    ).toBeNull();
    expect(sniffImage(text("<!doctype html>"))).toBeNull();
  });

  test("a lying content type doesn't help", async () => {
    routes["https://github.com/x.png"] = () =>
      new Response(text("<svg/>"), {
        headers: { "content-type": "image/png" },
      });
    expect(
      await fetchImage("https://github.com/x.png", githubImageHost)
    ).toBeNull();
  });

  test("too large a body is refused, declared or not", async () => {
    const big = png(180, MAX_FETCHED_IMAGE_BYTES + 1);
    routes["https://github.com/a.png"] = () => new Response(big);
    routes["https://github.com/b.png"] = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(big);
            controller.close();
          },
        })
      );
    expect(
      await fetchImage("https://github.com/a.png", githubImageHost)
    ).toBeNull();
    expect(
      await fetchImage("https://github.com/b.png", githubImageHost)
    ).toBeNull();
  });
});

describe("redirects", () => {
  test("follows GitHub to its avatar host", async () => {
    routes["https://github.com/octocat.png"] = () =>
      redirect("https://avatars.githubusercontent.com/u/1");
    routes["https://avatars.githubusercontent.com/u/1"] = () =>
      new Response(png());
    const image = await fetchImage(
      "https://github.com/octocat.png",
      githubImageHost
    );
    expect(image?.type).toBe("image/png");
  });

  test("never leaves the site or loops", async () => {
    for (const target of [
      "https://evil.io/x.png",
      "http://acme.com/x.png",
      "https://169.254.169.254/latest",
    ]) {
      routes = { "https://acme.com/x.png": () => redirect(target) };
      asked = [];
      expect(
        // biome-ignore lint/performance/noAwaitInLoops: each case resets the routes.
        await fetchImage("https://acme.com/x.png", sameSite("acme.com"))
      ).toBeNull();
      expect(asked).toEqual(["https://acme.com/x.png"]);
    }
    routes = { "https://acme.com/x.png": () => redirect("/x.png") };
    asked = [];
    expect(
      await fetchImage("https://acme.com/x.png", sameSite("acme.com"))
    ).toBeNull();
    expect(asked.length).toBe(4);
  });
});

describe("site icons", () => {
  const HTML = `<html><head>
    <link rel="icon" href="/icon.svg" type="image/svg+xml">
    <link rel="icon" sizes="32x32" href="/32.png">
    <link rel='apple-touch-icon' href='/touch.png?a=1&amp;b=2'>
    <link rel="icon" sizes="512x512" href="https://cdn.other.net/512.png">
    <link rel="stylesheet" href="/app.css"></head>`;

  test("declared raster icons, largest first", () => {
    expect(iconLinks(HTML)).toEqual([
      "https://cdn.other.net/512.png",
      "/touch.png?a=1&b=2",
      "/32.png",
    ]);
  });

  test("takes the best icon from the site itself", async () => {
    routes["https://acme.com/"] = () => redirect("https://www.acme.com/");
    routes["https://www.acme.com/"] = () => new Response(HTML);
    routes["https://www.acme.com/touch.png?a=1&b=2"] = () =>
      new Response(png());
    expect((await fetchSiteIcon("acme.com"))?.type).toBe("image/png");
    expect(asked).toEqual([
      "https://acme.com/",
      "https://www.acme.com/",
      "https://www.acme.com/touch.png?a=1&b=2",
    ]);
  });

  test("falls back to the well-known paths, then gives up", async () => {
    routes["https://acme.com/favicon.ico"] = () =>
      new Response(new Uint8Array([0, 0, 1, 0, 1, 0, 64, 64]));
    expect((await fetchSiteIcon("acme.com"))?.type).toBe("image/x-icon");
    routes = {};
    expect(await fetchSiteIcon("acme.com")).toBeNull();
    asked = [];
    expect(await fetchSiteIcon("server.local")).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe("a person's choice", () => {
  test("is never replaced by a found picture", () => {
    expect(canReplacePicture([], "site")).toBe(true);
    expect(canReplacePicture([{}], "github")).toBe(false);
    expect(canReplacePicture([{ source: "chosen" }], "github")).toBe(false);
    expect(canReplacePicture([{ source: "removed" }], "site")).toBe(false);
    expect(canReplacePicture([{ source: "site" }], "github")).toBe(true);
    expect(canReplacePicture([{ source: "github" }], "site")).toBe(false);
    expect(canReplacePicture([{ source: "github" }], "github")).toBe(true);
  });
});

describe("storing a found logo", () => {
  const ORG = "org_1";
  let db: FakeDb;
  let files: Set<string>;
  let members: unknown[];
  let ctx: never;

  beforeEach(() => {
    db = new FakeDb();
    files = new Set(["new"]);
    members = [{ role: "owner" }];
    ctx = {
      db,
      runQuery: () => Promise.resolve(members),
      storage: {
        delete: (id: string) => {
          files.delete(id);
          return Promise.resolve();
        },
        getUrl: (id: string) => Promise.resolve(`url:${id}`),
      },
    } as never;
  });

  const save = async (source: "github" | "site") => {
    mock.module("../convex/workspaces", () => ({
      requireActive: () => Promise.reject(new Error("unused")),
      requirePermission: () => Promise.reject(new Error("unused")),
      resolveActive: () => Promise.resolve(null),
    }));
    const { saveFound } = await import("../convex/workspaceLogo");
    const { _handler } = saveFound as unknown as {
      _handler: (ctx: unknown, args: unknown) => Promise<boolean>;
    };
    return await _handler(ctx, {
      organizationId: ORG,
      storageId: "new",
      source,
    });
  };

  test("fills an empty workspace", async () => {
    expect(await save("site")).toBe(true);
    const rows = await findLogoRows(ctx, ORG);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "site", storageId: "new" });
  });

  test("leaves an upload and a removal alone, and drops the file", async () => {
    await db.insert("workspaceIcons", {
      organizationId: ORG,
      storageId: "old",
    });
    expect(await save("github")).toBe(false);
    expect(files.has("new")).toBe(false);
    await deleteLogoRows(ctx, ORG);
    await db.insert("workspaceIcons", {
      organizationId: ORG,
      source: "removed",
    });
    expect(await save("github")).toBe(false);
    expect((await findLogoRows(ctx, ORG))[0]?.source).toBe("removed");
  });

  test("stores nothing for a workspace deleted meanwhile", async () => {
    members = [];
    expect(await save("site")).toBe(false);
    expect(await findLogoRows(ctx, ORG)).toHaveLength(0);
  });

  test("a removed avatar has no url", async () => {
    await db.insert("userAvatars", { userId: "u", source: "removed" });
    expect(await getAvatarUrl(ctx, "u")).toBeNull();
  });
});
