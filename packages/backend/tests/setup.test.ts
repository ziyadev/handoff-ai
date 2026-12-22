import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { LiveHarnessId } from "../convex/harnessProtocol";
import { FakeDb } from "./fake-db";

// First-run setup: what is connected (setup.status), the harness a role runs
// on when its own isn't connected (roleRunFor / pickRunnableHarness), pasted
// repository URLs (repositories.resolveUrl) and the default repository.
// Handlers run against the in-memory db with the workspace guards stubbed.

const ORG = "org_1";
const OTHER_ORG = "org_2";
const DANA = "user_dana";
const SAM = "user_sam";

let viewer: string | null = DANA;
const active = () =>
  viewer
    ? {
        userId: viewer,
        access: { organization: { id: ORG } },
        permissions: {},
        isFallback: false,
      }
    : null;
mock.module("../convex/workspaces", () => ({
  resolveActive: () => Promise.resolve(active()),
  requireActive: () => Promise.resolve(active()),
  requirePermission: () => Promise.resolve(active()),
}));

const { FALLBACK_ORDER, pickRunnableHarness } = await import(
  "../convex/harnessFallback"
);
const { roleRunFor, setThreadRoleOverride } = await import(
  "../convex/threadRoleOverrides"
);
const { parseRepoUrl } = await import("../convex/threadLinkParse");
const setup = await import("../convex/setup");
const repositories = await import("../convex/repositories");

type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
let db: FakeDb;
const run = async <T>(fn: unknown, args: unknown = {}) =>
  (await (fn as { _handler: Handler })._handler({ db }, args)) as T;

const connect = (harnessId: string, extra: Record<string, unknown> = {}) =>
  db.insert("harnessConnections", {
    organizationId: ORG,
    userId: "workspace",
    scope: "workspace",
    harnessId,
    status: "connected",
    connectedAt: 1,
    lastCheckedAt: 1,
    health: "ok",
    ...extra,
  });

const addRepo = (fullName: string, organizationId = ORG) => {
  const [owner, name] = fullName.split("/");
  return db.insert("repositories", {
    organizationId,
    githubRepoId: db.rows("repositories").length + 1,
    owner,
    name,
    fullName,
  });
};

const addThread = (
  number: number,
  createdBy: string,
  repositoryId: string | undefined,
  organizationId = ORG
) => db.insert("threads", { organizationId, number, createdBy, repositoryId });

const install = (accountLogin: string, extra: Record<string, unknown> = {}) =>
  db.insert("githubInstallations", {
    organizationId: ORG,
    installationId: 42,
    accountLogin,
    accountType: "Organization",
    ...extra,
  });

beforeEach(() => {
  db = new FakeDb();
  viewer = DANA;
});

describe("pickRunnableHarness", () => {
  const SUBSETS: LiveHarnessId[][] = [
    [],
    ["claude-code"],
    ["cursor"],
    ["github-copilot"],
    ["claude-code", "cursor"],
    ["claude-code", "github-copilot"],
    ["cursor", "github-copilot"],
    ["github-copilot", "cursor", "claude-code"],
  ];

  test("the wanted harness when usable, else the first usable in order", () => {
    for (const usable of SUBSETS) {
      for (const wanted of [...FALLBACK_ORDER, "codex"]) {
        const inOrder = FALLBACK_ORDER.filter((id) => usable.includes(id));
        const expected = inOrder.find((id) => id === wanted) ?? inOrder[0];
        expect(pickRunnableHarness(wanted, usable)).toBe(expected ?? null);
      }
    }
    expect(
      pickRunnableHarness("github-copilot", ["cursor", "claude-code"])
    ).toBe("claude-code");
    expect(
      pickRunnableHarness("claude-code", ["github-copilot", "cursor"])
    ).toBe("cursor");
  });
});

describe("roleRunFor", () => {
  const THREAD = "threads:1";
  const role = {
    _id: "agentRoles:1",
    organizationId: ORG,
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
  };
  const resolve = (over: Record<string, unknown> = {}) =>
    roleRunFor({ db } as never, THREAD as never, { ...role, ...over } as never);
  const own = {
    harnessId: "claude-code",
    modelId: "claude-sonnet-5-5",
    overridden: false,
  };

  test("the role's own harness when connected", async () => {
    await connect("claude-code");
    await connect("cursor");
    expect(await resolve()).toEqual(own);
  });

  test("another connected harness on its default model otherwise", async () => {
    await connect("claude-code", { needsReconnect: true });
    await connect("github-copilot");
    expect(await resolve()).toEqual({
      harnessId: "github-copilot",
      modelId: "default",
      overridden: false,
      fallbackFrom: "claude-code",
    });
    // A parked Codex role moves too.
    expect(await resolve({ harnessId: "codex" })).toMatchObject({
      harnessId: "github-copilot",
      fallbackFrom: "codex",
    });
  });

  test("nothing usable keeps the role's own; other rows never count", async () => {
    await connect("cursor", { status: "disconnected" });
    await connect("cursor", { organizationId: OTHER_ORG });
    await connect("cursor", { userId: DANA, scope: undefined });
    await connect("github-copilot", { scope: undefined });
    expect(await resolve()).toEqual(own);
  });

  test("a thread override never falls back", async () => {
    await connect("cursor");
    await setThreadRoleOverride({ db } as never, {
      thread: { _id: THREAD, organizationId: ORG } as never,
      role: role as never,
      harnessId: "github-copilot",
      setByKey: `user:${DANA}`,
    });
    expect(await resolve()).toMatchObject({
      harnessId: "github-copilot",
      overridden: true,
    });
    expect((await resolve()).fallbackFrom).toBeUndefined();
  });

  test("a role pinned to its own harness doesn't fall back either", async () => {
    await connect("cursor");
    const set = (wanted: { harnessId?: string; modelId?: string }) =>
      setThreadRoleOverride({ db } as never, {
        thread: { _id: THREAD, organizationId: ORG } as never,
        role: role as never,
        setByKey: `user:${DANA}`,
        ...wanted,
      });
    // It runs on Cursor now; its own harness brings its own model back.
    expect(await set({ harnessId: "claude-code" })).toEqual({
      ...own,
      overridden: true,
      changed: true,
    });
    expect(await resolve()).toEqual({ ...own, overridden: true });
    // Changing the model back and forth keeps the pin.
    await set({ modelId: "claude-opus-5-5" });
    await set({ modelId: own.modelId });
    expect(await resolve()).toEqual({ ...own, overridden: true });
    expect(db.rows("threadRoleOverrides")).toHaveLength(1);
  });
});

interface Status {
  defaultRepositoryId: string | null;
  github: { installed: boolean; repoCount: number };
  harness: { connected: string[]; needsReconnect: string[] };
  ready: boolean;
}
const status = () => run<Status | null>(setup.status);

describe("setup.status", () => {
  test("null when signed out", async () => {
    viewer = null;
    expect(await status()).toBeNull();
  });

  test("an empty workspace, then a ready one", async () => {
    expect(await status()).toEqual({
      harness: { connected: [], needsReconnect: [] },
      github: { installed: false, repoCount: 0 },
      ready: false,
      defaultRepositoryId: null,
    });
    await connect("cursor");
    await connect("claude-code", { needsReconnect: true });
    await connect("github-copilot", { status: "disconnected" });
    await install("acme");
    expect(await status()).toMatchObject({
      harness: { connected: ["cursor"], needsReconnect: ["claude-code"] },
      github: { installed: true, repoCount: 0 },
      ready: false,
    });
    const repo = await addRepo("acme/shop");
    await addRepo("other/secret", OTHER_ORG);
    expect(await status()).toMatchObject({
      github: { repoCount: 1 },
      ready: true,
      defaultRepositoryId: repo,
    });
  });

  test("a suspended installation doesn't count", async () => {
    await install("acme", { suspendedAt: 5 });
    expect((await status())?.github.installed).toBe(false);
  });

  test("the default repository is the viewer's latest thread's", async () => {
    const shop = await addRepo("acme/shop");
    const web = await addRepo("acme/web");
    expect((await status())?.defaultRepositoryId).toBeNull();
    await addThread(1, DANA, web);
    await addThread(2, DANA, shop);
    await addThread(3, DANA, undefined);
    await addThread(4, DANA, "repositories:gone");
    await addThread(5, SAM, web);
    expect((await status())?.defaultRepositoryId).toBe(shop);
    viewer = SAM;
    expect((await status())?.defaultRepositoryId).toBe(web);
  });
});

describe("pasted repository URLs", () => {
  test("parseRepoUrl reads every GitHub form", () => {
    for (const text of [
      "https://github.com/acme/shop",
      "http://www.github.com/acme/shop/",
      " github.com/acme/shop.git ",
      "https://github.com/acme/shop/pull/12/files?w=1#diff",
      "https://github.com/acme/shop/tree/main/src",
      "git@github.com:acme/shop.git",
      "ssh://git@github.com/acme/shop.git",
      "acme/shop",
    ]) {
      expect(parseRepoUrl(text)).toEqual({ owner: "acme", name: "shop" });
    }
  });

  test("anything else is refused", () => {
    for (const text of [
      "",
      "acme",
      "https://github.com/acme",
      "https://github.com/settings/tokens",
      "https://github.com/orgs/acme",
      "https://gitlab.com/acme/shop",
      "https://gist.github.com/acme/shop",
      "https://github.com.evil.test/acme/shop",
      "https://github.com/acme/..",
      "https://github.com/-acme/shop",
      "javascript:alert(1)",
      "fix the bug in acme/shop",
    ]) {
      expect(parseRepoUrl(text)).toBeNull();
    }
  });

  const resolveUrl = (url: string) => run(repositories.resolveUrl, { url });

  test("connected, by any case, only in this workspace", async () => {
    const repositoryId = await addRepo("Acme/Shop");
    await addRepo("other/secret", OTHER_ORG);
    expect(await resolveUrl("https://github.com/acme/shop/issues/3")).toEqual({
      status: "connected",
      repositoryId,
    });
    expect(await resolveUrl("other/secret")).toEqual({
      status: "not_connected",
      owner: "other",
      name: "secret",
      installed: false,
      installUrl: null,
    });
  });

  test("not connected links to the account's installation", async () => {
    await install("Acme");
    expect(await resolveUrl("github.com/acme/new")).toEqual({
      status: "not_connected",
      owner: "acme",
      name: "new",
      installed: true,
      installUrl:
        "https://github.com/organizations/Acme/settings/installations/42",
    });
  });

  test("invalid text, and signed out", async () => {
    expect(await resolveUrl("nope")).toEqual({ status: "invalid" });
    viewer = null;
    expect(await resolveUrl("acme/shop")).toEqual({ status: "invalid" });
  });
});
