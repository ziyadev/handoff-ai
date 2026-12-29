import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { X509Certificate } from "node:crypto";
import { serve } from "bun";
import { makePhoneCert } from "./phone-cert.ts";
import {
  answeredRequest,
  createGateway,
  DEVICE_COOKIE,
  deviceNameFrom,
  isConvexPath,
  sentRequest,
  sha256Hex,
} from "./phone-gateway.ts";

// The phone gateway (phone-gateway.ts) between fake upstreams: only a paired
// device's cookie gets through, a code works once, removing a device refuses
// its next request and closes its live socket, and the web app never sees
// the credential or the desktop key.

const CODE = "one-time-code";
const KEY = "desktop-key";
const devices = new Map<string, string>();
const codes = new Set([sha256Hex(CODE)]);
const seenCookies: string[] = [];
const convexEvents: string[] = [];
const SLOW_MUTATION_MS = 300;
const POLL_MS = 20;

const web = serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const url = new URL(request.url);
    seenCookies.push(request.headers.get("cookie") ?? "");
    if (url.pathname === "/api/desktop/sign-in") {
      const ok = url.searchParams.get("key") === KEY;
      const headers = new Headers({ location: `${url.origin}/dashboard` });
      if (ok) {
        headers.append("set-cookie", "better-auth.session_token=s; Path=/");
        headers.append(
          "set-cookie",
          `handoff-desktop-key=${KEY}; Path=/api/desktop`
        );
      }
      return new Response(null, { status: 302, headers });
    }
    return new Response(
      `web ${url.pathname} origin=${request.headers.get("origin") ?? ""}`
    );
  },
});

const convex = serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request, server) => {
    if (server.upgrade(request, { data: undefined })) {
      return;
    }
    return new Response(`convex ${new URL(request.url).pathname}`);
  },
  websocket: {
    message: (socket, message) => {
      const text = String(message);
      if (text.startsWith('{"type":"Mutation"')) {
        // A slow mutation: answered after the phone has gone.
        setTimeout(() => {
          convexEvents.push("answered");
          socket.send(
            '{"type":"MutationResponse","requestId":7,"success":true}'
          );
        }, SLOW_MUTATION_MS);
        return;
      }
      socket.send(`echo ${text}`);
    },
    close: () => {
      convexEvents.push("closed");
    },
  },
});

const gateway = createGateway({
  convexUrl: `http://127.0.0.1:${convex.port}`,
  webUrl: `http://127.0.0.1:${web.port}`,
  signIn: { email: "you@handoff.local", key: KEY, password: "pw" },
  checkDevice: (tokenHash) => {
    const deviceId = devices.get(tokenHash);
    return Promise.resolve(
      deviceId ? { deviceId, lastSeenAt: Date.now() } : null
    );
  },
  redeem: ({ tokenHash, deviceTokenHash }) => {
    if (!codes.delete(tokenHash)) {
      return Promise.resolve(false);
    }
    devices.set(deviceTokenHash, `device-${devices.size + 1}`);
    return Promise.resolve(true);
  },
  touch: () => undefined,
});

const cert = makePhoneCert(["127.0.0.1"]);
let gatewayServer: ReturnType<typeof serve>;
let base = "";

beforeAll(() => {
  gatewayServer = serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { cert: cert.cert, key: cert.key },
    fetch: (request, bunServer) => gateway.fetch(request, bunServer),
    websocket: gateway.websocket,
  });
  base = `https://127.0.0.1:${gatewayServer.port}`;
});

afterAll(() => {
  gatewayServer.stop(true);
  web.stop(true);
  convex.stop(true);
});

const get = (path: string, cookie?: string) =>
  fetch(`${base}${path}`, {
    headers: cookie ? { cookie, origin: "https://192.168.1.9:14443" } : {},
    redirect: "manual",
    tls: { rejectUnauthorized: false },
  } as RequestInit);

let deviceCookie = "";

describe("phone gateway", () => {
  test("the certificate is a valid self-signed server certificate", () => {
    const parsed = new X509Certificate(cert.cert);
    expect(parsed.verify(parsed.publicKey)).toBe(true);
    expect(parsed.subjectAltName).toContain("IP Address:127.0.0.1");
  });

  test("names devices from their browser", () => {
    expect(deviceNameFrom("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)")).toBe(
      "iPhone"
    );
    expect(
      deviceNameFrom("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile")
    ).toBe("Android phone");
    expect(deviceNameFrom(null)).toBe("Phone");
  });

  test("routes Convex but not the web app's own /api", () => {
    expect(isConvexPath("/api/1.51.0/sync")).toBe(true);
    expect(isConvexPath("/api/auth/get-session")).toBe(false);
    expect(isConvexPath("/api/desktop/sign-in")).toBe(false);
    expect(isConvexPath("/dashboard")).toBe(false);
  });

  test("refuses everything without a paired device", async () => {
    for (const path of ["/", "/dashboard", "/api/query"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one path at a time.
      expect((await get(path)).status).toBe(403);
    }
    expect((await get("/", `${DEVICE_COOKIE}=forged`)).status).toBe(403);
    expect((await get("/pair?t=wrong")).status).toBe(403);
  });

  test("a code pairs once and signs the phone in without the desktop key", async () => {
    const paired = await get(`/pair?t=${CODE}`);
    expect(paired.status).toBe(302);
    expect(paired.headers.get("location")).toBe("/dashboard");
    const cookies = paired.headers.getSetCookie();
    expect(
      cookies.some((cookie) => cookie.startsWith("better-auth.session_token="))
    ).toBe(true);
    expect(
      cookies.some((cookie) => cookie.startsWith("handoff-desktop-key="))
    ).toBe(false);
    const device = cookies.find((cookie) =>
      cookie.startsWith(`${DEVICE_COOKIE}=`)
    );
    expect(device).toContain("HttpOnly");
    expect(device).toContain("Secure");
    deviceCookie = device?.split(";")[0] ?? "";
    expect((await get(`/pair?t=${CODE}`)).status).toBe(403);
  });

  test("a paired device reaches the web app and Convex", async () => {
    const page = await get("/dashboard", `${deviceCookie}; other=1`);
    expect(await page.text()).toBe(
      `web /dashboard origin=http://127.0.0.1:${web.port}`
    );
    expect(seenCookies.at(-1)).toBe("other=1");
    expect(await (await get("/api/query", deviceCookie)).text()).toBe(
      "convex /api/query"
    );
  });

  test("tells Convex sync requests and their answers apart", () => {
    expect(
      sentRequest('{"type":"Mutation","requestId":2,"udfPath":"a:b"}')
    ).toBe("Mutation:2");
    expect(sentRequest('{"type":"Action","requestId":0}')).toBe("Action:0");
    expect(sentRequest('{"type":"ModifyQuerySet","baseVersion":1}')).toBe(
      undefined
    );
    expect(
      answeredRequest('{"type":"MutationResponse","requestId":2,"ts":"x"}')
    ).toBe("Mutation:2");
    expect(answeredRequest('{"type":"Transition"}')).toBe(undefined);
    expect(answeredRequest(new ArrayBuffer(1))).toBe(undefined);
  });

  test("a phone that leaves right after a yes still gets it saved", async () => {
    const socket = new WebSocket(
      `${base.replace("https", "wss")}/api/1.51.0/sync`,
      {
        headers: { cookie: deviceCookie },
        tls: { rejectUnauthorized: false },
      } as unknown as string[]
    );
    await new Promise((done) => socket.addEventListener("open", done));
    convexEvents.length = 0;
    socket.send('{"type":"Mutation","requestId":7,"udfPath":"threads:yes"}');
    socket.close();
    const deadline = Date.now() + SLOW_MUTATION_MS * 10;
    while (!convexEvents.includes("closed") && Date.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: polling.
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
    expect(convexEvents).toEqual(["answered", "closed"]);
    expect(gateway.openSockets()).toBe(0);
  });

  test("stopping the gateway drops a phone's Convex socket at once, drain or not", async () => {
    const socket = new WebSocket(
      `${base.replace("https", "wss")}/api/1.51.0/sync`,
      {
        headers: { cookie: deviceCookie },
        tls: { rejectUnauthorized: false },
      } as unknown as string[]
    );
    await new Promise((done) => socket.addEventListener("open", done));
    convexEvents.length = 0;
    socket.send('{"type":"Mutation","requestId":7,"udfPath":"threads:yes"}');
    socket.close();
    // Draining: the phone is gone, Convex hasn't answered the mutation yet.
    await new Promise((done) => setTimeout(done, SLOW_MUTATION_MS / 3));
    expect(gateway.openSockets()).toBe(1);
    const deadline = Date.now() + SLOW_MUTATION_MS * 2;
    gateway.closeAll();
    expect(gateway.openSockets()).toBe(0);
    while (!convexEvents.includes("closed") && Date.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: polling.
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
    // Closed before the slow answer came: nothing waits out the drain.
    expect(convexEvents).toEqual(["closed"]);
    // Let the slow answer land before the next test.
    await new Promise((done) => setTimeout(done, SLOW_MUTATION_MS));
  });

  test("removing the device refuses it and closes its socket", async () => {
    const socket = new WebSocket(
      `${base.replace("https", "wss")}/api/1.51.0/sync`,
      {
        headers: { cookie: deviceCookie },
        tls: { rejectUnauthorized: false },
      } as unknown as string[]
    );
    const echoed = new Promise<string>((done) => {
      socket.addEventListener("message", (event) => done(String(event.data)));
    });
    await new Promise((done) => socket.addEventListener("open", done));
    socket.send("hello");
    expect(await echoed).toBe("echo hello");
    const closed = new Promise<number>((done) => {
      socket.addEventListener("close", (event) => done(event.code));
    });
    devices.clear();
    await gateway.sweep();
    expect(await closed).toBe(4401);
    expect((await get("/dashboard", deviceCookie)).status).toBe(403);
  });
});
