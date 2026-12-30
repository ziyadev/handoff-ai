import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  EXTENSION_PATH,
  ExtensionBridge,
  groupTitleOf,
  WELCOME,
} from "../src/local/browser-extension.ts";

// The bridge between Handoff and its extension (browser-extension.ts),
// with a stand-in for the extension: who may connect, and what the relay
// answers for Playwright. Real Chrome: browser-extension.test.ts.

const RELAY_TOKEN = /t=[^&]+/u;
const EXTENSION_ID = "akedahibbieakggafecdbklnnbhfbfij";
const ORIGIN = `chrome-extension://${EXTENSION_ID}`;
const PORT = 47_900 + Math.floor(Math.random() * 90);
const dirs: string[] = [];
const bridges: ExtensionBridge[] = [];

afterEach(() => {
  for (const bridge of bridges.splice(0)) {
    bridge.stop();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const newBridge = () => {
  const dir = mkdtempSync(join(tmpdir(), "handoff-bridge-"));
  dirs.push(dir);
  const bridge = new ExtensionBridge({
    dir,
    log: () => undefined,
    ports: [PORT],
    extensionIds: [EXTENSION_ID],
  });
  bridges.push(bridge);
  return { bridge, dir };
};

const open = (url: string, origin?: string) =>
  new WebSocket(url, origin ? { headers: { origin } } : {});

const next = (ws: WebSocket): Promise<Record<string, unknown>> =>
  new Promise((resolve) => {
    const onMessage = (event: MessageEvent) => {
      ws.removeEventListener("message", onMessage);
      resolve(JSON.parse(String(event.data)) as Record<string, unknown>);
    };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("close", (event) =>
      resolve({ closed: (event as CloseEvent).code })
    );
  });

const opened = (ws: WebSocket) =>
  new Promise((resolve) => ws.addEventListener("open", resolve));

/** A stand-in extension: paired, welcomed, answering what it's asked. */
const fakeExtension = async (
  token: string,
  answer: (method: string, params: Record<string, unknown>) => unknown
) => {
  const asked: string[] = [];
  const ws = open(`ws://127.0.0.1:${PORT}${EXTENSION_PATH}`, ORIGIN);
  await opened(ws);
  ws.send(
    JSON.stringify({
      type: "hello",
      token,
      version: "0.1.0",
      browser: "Mozilla/5.0 Chrome/159.0.1.2 Safari/537.36",
      incognito: false,
    })
  );
  expect(await next(ws)).toEqual({ type: WELCOME });
  ws.addEventListener("message", (event) => {
    const request = JSON.parse(String(event.data)) as {
      id: number;
      method: string;
      params: Record<string, unknown>;
    };
    asked.push(request.method);
    ws.send(
      JSON.stringify({
        id: request.id,
        result: answer(request.method, request.params),
      })
    );
  });
  return { ws, asked };
};

const tokenOf = (urls: string[]): string =>
  decodeURIComponent(
    new URLSearchParams(new URL(urls[0] ?? "").hash.slice(1)).get("token") ?? ""
  );

test("only Handoff's extension with the paired token connects", async () => {
  const { bridge, dir } = newBridge();
  expect(bridge.status()).toMatchObject({ connected: false, paired: false });
  const { urls } = await bridge.pair();
  expect(urls[0]).toStartWith(
    `chrome-extension://${EXTENSION_ID}/pair.html#port=${PORT}&token=`
  );
  // The pairing is the person's alone (owner-only file).
  if (process.platform !== "win32") {
    expect(statSync(join(dir, "extension.json")).mode % 0o1000).toBe(0o600);
  }
  // A website (any other origin) is refused before any WebSocket opens.
  const fromSite = await fetch(`http://127.0.0.1:${PORT}${EXTENSION_PATH}`, {
    headers: { origin: "https://example.com", upgrade: "websocket" },
  });
  expect(fromSite.status).toBe(403);
  // The extension with a wrong token is closed.
  const wrong = open(`ws://127.0.0.1:${PORT}${EXTENSION_PATH}`, ORIGIN);
  await opened(wrong);
  wrong.send(JSON.stringify({ type: "hello", token: "y".repeat(43) }));
  expect(await next(wrong)).toEqual({ closed: 4003 });
  // With the paired one, welcomed.
  await fakeExtension(tokenOf(urls), () => ({}));
  expect(bridge.status()).toMatchObject({
    connected: true,
    paired: true,
    browser: "Google Chrome",
  });
  // Paired again: the old token stops working.
  const again = await bridge.pair();
  expect(tokenOf(again.urls)).not.toBe(tokenOf(urls));
});

test("the relay takes local programs only, and answers for its group alone", async () => {
  const { bridge } = newBridge();
  const { urls } = await bridge.pair();
  const ext = await fakeExtension(tokenOf(urls), (method) => {
    if (method === "tabs.list") {
      return [];
    }
    if (method === "tab.create") {
      return {
        tabId: 7,
        key: "thread-1",
        groupId: 3,
        title: "",
        url: "about:blank",
      };
    }
    return {};
  });
  const relay = bridge.relayUrl("thread-1", "HND-12 Post on X");
  // A page (it sends an Origin) can't use the relay, nor a wrong token.
  const fromPage = await fetch(relay.replace("ws:", "http:"), {
    headers: { origin: "https://example.com", upgrade: "websocket" },
  });
  expect(fromPage.status).toBe(403);
  const wrongToken = await fetch(
    relay.replace("ws:", "http:").replace(RELAY_TOKEN, "t=nope"),
    { headers: { upgrade: "websocket" } }
  );
  expect(wrongToken.status).toBe(403);

  const client = open(relay);
  await opened(client);
  const send = async (message: Record<string, unknown>) => {
    const answer = next(client);
    client.send(JSON.stringify(message));
    return await answer;
  };
  expect(await send({ id: 1, method: "Browser.getVersion" })).toMatchObject({
    id: 1,
    result: { product: "Chrome/159.0.1.2" },
  });
  // The person's cookies: never, at the browser or a tab.
  expect(await send({ id: 2, method: "Storage.getCookies" })).toMatchObject({
    id: 2,
    error: { message: expect.stringContaining("never reads") },
  });
  // A tab outside the group: no such session (nothing reaches the browser).
  const before = ext.asked.length;
  expect(
    await send({ id: 3, method: "Runtime.evaluate", sessionId: "tab-99" })
  ).toMatchObject({ id: 3, sessionId: "tab-99", error: {} });
  expect(ext.asked.length).toBe(before);
  // A new tab opens in the group, titled after the task, and attaches.
  await send({
    id: 4,
    method: "Target.setAutoAttach",
    params: { autoAttach: true, flatten: true },
  });
  const attached: Record<string, unknown>[] = [];
  client.addEventListener("message", (event) => {
    attached.push(JSON.parse(String(event.data)) as Record<string, unknown>);
  });
  client.send(
    JSON.stringify({
      id: 5,
      method: "Target.createTarget",
      params: { url: "about:blank" },
    })
  );
  await sleep(100);
  expect(attached.map((message) => message.method ?? message.id)).toEqual([
    "Target.attachedToTarget",
    5,
  ]);
  expect(ext.asked).toContain("tab.create");
  // Closing Playwright's connection never closes the person's browser.
  expect(await send({ id: 6, method: "Browser.close" })).toEqual({
    id: 6,
    result: {},
  });
});

test("a tab group title is one short line", () => {
  expect(groupTitleOf("HND-12 Post on X")).toBe("HND-12 Post on X");
  expect(groupTitleOf("  \n ")).toBe("Handoff");
  expect(groupTitleOf(undefined)).toBe("Handoff");
  expect(groupTitleOf("a\nb")).toBe("a b");
  expect(groupTitleOf("x".repeat(80))).toHaveLength(60);
});
