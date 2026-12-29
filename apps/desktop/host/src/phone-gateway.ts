import { createHash, randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { CONVEX_URL, WEB_URL } from "./config.ts";
import { runFunction } from "./convex-admin.ts";
import type { DesktopSignIn } from "./local-account.ts";
import { errorMessage, log } from "./log.ts";
import { loadPhoneCert } from "./phone-cert.ts";

/**
 * Handoff on your phone: an HTTPS server on the local network that serves
 * the web app to paired phones (packages/backend/convex/phoneModel.ts has
 * the pairing design). It listens only while a phone is paired or a pairing
 * code is live (Settings > Phone), on every interface at PHONE_PORT, and
 * refuses every request without a paired device's cookie except `/pair`
 * with a live one-time code.
 *
 * It forwards to the same servers the window uses: Convex's sync and HTTP
 * API (`/api/*` except the web app's own `/api/auth` and `/api/desktop`) to
 * :13210, everything else to the web app on :14000. The web app, served over
 * https, points its Convex client at this origin (apps/web/src/lib/convex.ts).
 * Open sockets are checked again every few seconds, so removing a device
 * cuts its live connection too. When a phone's socket drops, its Convex
 * socket stays open until the mutations and actions it sent are answered
 * (Convex abandons what a closed socket had running).
 */

export const PHONE_PORT = Number(process.env.HANDOFF_PHONE_PORT ?? 14_443);
export const DEVICE_COOKIE = "handoff-device";
const DESKTOP_KEY_COOKIE = "handoff-desktop-key";
const DEVICE_COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;
const DEVICE_TOKEN_BYTES = 32;
const WATCH_MS = 2000;
const BACKOFF_MS = 10_000;
const CHECK_CACHE_MS = 2000;
const SOCKET_SWEEP_MS = 3000;
const TOUCH_EVERY_MS = 60_000;
/** How long a closed phone's Convex socket may wait for its answers. */
const DRAIN_MAX_MS = 30_000;
/** Close code for a socket whose device was removed. */
const REVOKED_CLOSE = 4401;
const FORBIDDEN = 403;
const FOUND = 302;

/** The web app's own routes under /api; the rest of /api is Convex. */
const WEB_API_PREFIXES = ["/api/auth/", "/api/desktop/"];
const TAILNET_FIRST = 100;
const TAILNET_SECOND_MIN = 64;
const TAILNET_SECOND_MAX = 127;
const LINK_LOCAL = "169.254.";
const HTTP_SCHEME = /^http/u;

export interface GatewayAddress {
  address: string;
  kind: "lan" | "tailnet";
}

const isTailnet = (address: string): boolean => {
  const [first, second] = address.split(".").map(Number);
  return (
    first === TAILNET_FIRST &&
    (second ?? 0) >= TAILNET_SECOND_MIN &&
    (second ?? 0) <= TAILNET_SECOND_MAX
  );
};

/**
 * Where a phone can reach this computer: its IPv4 addresses, same Wi-Fi
 * first, then Tailscale's (100.64.0.0/10, which works away from home).
 * `HANDOFF_PHONE_ADDRESS` (comma-separated) replaces them (tests).
 */
export const gatewayAddresses = (): GatewayAddress[] => {
  const override = process.env.HANDOFF_PHONE_ADDRESS;
  if (override) {
    return override
      .split(",")
      .map((address) => address.trim())
      .filter(Boolean)
      .map((address) => ({ address, kind: "lan" }));
  }
  const found: GatewayAddress[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      const usable =
        entry.family === "IPv4" &&
        !entry.internal &&
        !entry.address.startsWith(LINK_LOCAL);
      if (usable) {
        found.push({
          address: entry.address,
          kind: isTailnet(entry.address) ? "tailnet" : "lan",
        });
      }
    }
  }
  return found.sort(
    (a, b) => Number(a.kind === "tailnet") - Number(b.kind === "tailnet")
  );
};

export const sha256Hex = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

export const cookieOf = (
  header: string | null,
  name: string
): string | undefined => {
  for (const part of (header ?? "").split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName === name) {
      return rest.join("=");
    }
  }
};

/** The Cookie header without ours (the web app never sees the credential). */
const withoutCookie = (header: string, name: string): string =>
  header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${name}=`))
    .join("; ");

const IPHONE = /iPhone/u;
const IPAD = /iPad|Macintosh.*Mobile/u;
const ANDROID_TABLET = /Android(?!.*Mobile)/u;
const ANDROID = /Android/u;

/** "iPhone", "Android phone"… for the device list. */
export const deviceNameFrom = (userAgent: string | null): string => {
  const agent = userAgent ?? "";
  if (IPHONE.test(agent)) {
    return "iPhone";
  }
  if (IPAD.test(agent)) {
    return "iPad";
  }
  if (ANDROID_TABLET.test(agent)) {
    return "Android tablet";
  }
  if (ANDROID.test(agent)) {
    return "Android phone";
  }
  return "Phone";
};

export const isConvexPath = (pathname: string): boolean =>
  pathname.startsWith("/api/") &&
  !WEB_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));

const PAGE_STYLE =
  "font:16px/1.5 system-ui,sans-serif;max-width:28rem;margin:18vh auto;padding:0 24px;color:#1c1b19;background:#f5f3ef";

const page = (status: number, title: string, body: string): Response =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body style="${PAGE_STYLE}"><h1 style="font-size:22px">${title}</h1><p>${body}</p></body></html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    }
  );

const NOT_PAIRED_BODY =
  "On your computer, open Handoff, go to Settings &gt; Phone and scan the code with this phone.";

export const notPaired = (): Response =>
  page(FORBIDDEN, "This phone isn't paired with Handoff", NOT_PAIRED_BODY);

const codeRefused = (): Response =>
  page(
    FORBIDDEN,
    "This pairing code doesn't work anymore",
    "Codes work once and for 10 minutes. On your computer, open Handoff, go to Settings &gt; Phone and make a new one."
  );

export interface GatewayDeps {
  /** The device behind a credential hash, or null (not paired / removed). */
  checkDevice: (
    tokenHash: string
  ) => Promise<{ deviceId: string; lastSeenAt: number | null } | null>;
  convexUrl: string;
  /** Redeems a one-time code for a new device; false when refused. */
  redeem: (args: {
    deviceTokenHash: string;
    name: string;
    tokenHash: string;
  }) => Promise<boolean>;
  signIn?: DesktopSignIn;
  touch: (deviceId: string) => void;
  webUrl: string;
}

interface SocketData {
  protocols: string | null;
  target: string;
  tokenHash: string;
}

interface ProxySocket {
  close: (code?: number, reason?: string) => void;
  data: SocketData;
  send: (message: string | ArrayBuffer | Uint8Array) => void;
}

interface UpgradeServer {
  upgrade: (
    request: Request,
    options: { data: SocketData; headers?: HeadersInit }
  ) => boolean;
}

const SENT_REQUEST =
  /^\{"type":"(?<kind>Mutation|Action)","requestId":(?<id>\d+)[,}]/u;
const ANSWER =
  /^\{"type":"(?<kind>Mutation|Action)Response","requestId":(?<id>\d+)[,}]/u;

const requestKey = (match: RegExpExecArray | null): string | undefined =>
  match?.groups ? `${match.groups.kind}:${match.groups.id}` : undefined;

/**
 * "Mutation:3" for a Convex sync message that runs a mutation or an action
 * (convex/browser's protocol: the type and request id come first), else
 * undefined.
 */
export const sentRequest = (message: unknown): string | undefined =>
  requestKey(typeof message === "string" ? SENT_REQUEST.exec(message) : null);

/** The request a Convex sync reply answers, in sentRequest's form. */
export const answeredRequest = (message: unknown): string | undefined =>
  requestKey(typeof message === "string" ? ANSWER.exec(message) : null);

/** The request handler and socket bridge, apart from Bun.serve (tested). */
export const createGateway = (deps: GatewayDeps) => {
  const cache = new Map<string, { at: number; deviceId: string | null }>();
  const touched = new Map<string, number>();
  const upstreams = new Map<ProxySocket, WebSocket>();
  const pending = new Map<ProxySocket, (string | ArrayBuffer | Uint8Array)[]>();
  /** Mutations and actions a phone sent that Convex hasn't answered yet. */
  const inFlight = new Map<ProxySocket, Set<string>>();
  /** Phones gone while Convex still works on what they sent. */
  const draining = new Map<ProxySocket, ReturnType<typeof setTimeout>>();

  const deviceFor = async (
    request: Request,
    fresh = false
  ): Promise<{ deviceId: string; tokenHash: string } | null> => {
    const token = cookieOf(request.headers.get("cookie"), DEVICE_COOKIE);
    if (!token) {
      return null;
    }
    const tokenHash = sha256Hex(token);
    const cached = cache.get(tokenHash);
    if (!fresh && cached && Date.now() - cached.at < CHECK_CACHE_MS) {
      return cached.deviceId ? { deviceId: cached.deviceId, tokenHash } : null;
    }
    const found = await deps.checkDevice(tokenHash);
    cache.set(tokenHash, { at: Date.now(), deviceId: found?.deviceId ?? null });
    if (!found) {
      return null;
    }
    const last = Math.max(
      found.lastSeenAt ?? 0,
      touched.get(found.deviceId) ?? 0
    );
    if (Date.now() - last >= TOUCH_EVERY_MS) {
      touched.set(found.deviceId, Date.now());
      deps.touch(found.deviceId);
    }
    return { deviceId: found.deviceId, tokenHash };
  };

  const pair = async (request: Request, url: URL): Promise<Response> => {
    const code = url.searchParams.get("t") ?? "";
    const deviceToken = randomBytes(DEVICE_TOKEN_BYTES).toString("base64url");
    const ok =
      code.length > 0 &&
      (await deps.redeem({
        tokenHash: sha256Hex(code),
        deviceTokenHash: sha256Hex(deviceToken),
        name: deviceNameFrom(request.headers.get("user-agent")),
      }));
    if (!ok) {
      return codeRefused();
    }
    const headers = new Headers({ "cache-control": "no-store" });
    headers.append(
      "set-cookie",
      `${DEVICE_COOKIE}=${deviceToken}; Path=/; Max-Age=${DEVICE_COOKIE_MAX_AGE_S}; HttpOnly; Secure; SameSite=Lax`
    );
    let location = "/sign-in";
    if (deps.signIn) {
      // Signs the phone in to this computer's account the way the window
      // is (routes/api/desktop/sign-in.ts); the key itself stays here.
      const search = new URLSearchParams({
        key: deps.signIn.key,
        redirect: "/dashboard",
      });
      const signIn = await fetch(
        `${deps.webUrl}/api/desktop/sign-in?${search.toString()}`,
        {
          headers: { "user-agent": request.headers.get("user-agent") ?? "" },
          redirect: "manual",
        }
      );
      for (const cookie of signIn.headers.getSetCookie()) {
        if (!cookie.startsWith(`${DESKTOP_KEY_COOKIE}=`)) {
          headers.append("set-cookie", cookie);
        }
      }
      location =
        relativeLocation(signIn.headers.get("location"), deps.webUrl) ??
        "/dashboard";
    }
    headers.set("location", location);
    log("phone", "a phone was paired");
    return new Response(null, { status: FOUND, headers });
  };

  const forward = async (request: Request, url: URL): Promise<Response> => {
    const base = isConvexPath(url.pathname) ? deps.convexUrl : deps.webUrl;
    const headers = new Headers(request.headers);
    headers.delete("host");
    const cookie = headers.get("cookie");
    if (cookie) {
      const rest = withoutCookie(cookie, DEVICE_COOKIE);
      if (rest) {
        headers.set("cookie", rest);
      } else {
        headers.delete("cookie");
      }
    }
    // Better Auth only trusts the app's own origin; the device check above
    // is what lets this phone in.
    if (headers.has("origin")) {
      headers.set("origin", deps.webUrl);
    }
    headers.delete("referer");
    const hasBody = !(request.method === "GET" || request.method === "HEAD");
    const upstream = await fetch(`${base}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: "manual",
      decompress: false,
      duplex: "half",
    } as RequestInit);
    const out = new Headers(upstream.headers);
    const location = relativeLocation(out.get("location"), deps.webUrl);
    if (location) {
      out.set("location", location);
    }
    out.delete("set-cookie");
    for (const setCookie of upstream.headers.getSetCookie()) {
      if (!setCookie.startsWith(`${DESKTOP_KEY_COOKIE}=`)) {
        out.append("set-cookie", setCookie);
      }
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: out,
    });
  };

  const fetchHandler = async (
    request: Request,
    server: UpgradeServer
  ): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname === "/pair") {
      return await pair(request, url);
    }
    const device = await deviceFor(request);
    if (!device) {
      return notPaired();
    }
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      if (!isConvexPath(url.pathname)) {
        return new Response("Not found", { status: 404 });
      }
      const target = `${deps.convexUrl.replace(HTTP_SCHEME, "ws")}${url.pathname}${url.search}`;
      const upgraded = server.upgrade(request, {
        data: {
          target,
          tokenHash: device.tokenHash,
          protocols: request.headers.get("sec-websocket-protocol"),
        },
      });
      return upgraded
        ? undefined
        : new Response("Upgrade failed", { status: 400 });
    }
    try {
      return await forward(request, url);
    } catch (error) {
      log("phone", `forwarding ${url.pathname} failed: ${errorMessage(error)}`);
      return new Response("Handoff isn't answering on the computer.", {
        status: 502,
      });
    }
  };

  /** Drops a phone socket's bridge and closes its Convex socket. */
  const release = (socket: ProxySocket) => {
    clearTimeout(draining.get(socket));
    draining.delete(socket);
    pending.delete(socket);
    inFlight.delete(socket);
    const upstream = upstreams.get(socket);
    upstreams.delete(socket);
    upstream?.close();
  };

  /** A closed phone's Convex socket, once nothing it sent is unanswered. */
  const releaseIfDone = (socket: ProxySocket) => {
    const queued = pending.get(socket)?.length ?? 0;
    const unanswered = inFlight.get(socket)?.size ?? 0;
    if (draining.has(socket) && queued === 0 && unanswered === 0) {
      release(socket);
    }
  };

  const websocket = {
    open: (socket: ProxySocket) => {
      const upstream = new WebSocket(socket.data.target);
      upstream.binaryType = "arraybuffer";
      upstreams.set(socket, upstream);
      pending.set(socket, []);
      inFlight.set(socket, new Set());
      upstream.addEventListener("open", () => {
        for (const message of pending.get(socket) ?? []) {
          upstream.send(message);
        }
        pending.delete(socket);
        releaseIfDone(socket);
      });
      upstream.addEventListener("message", (event) => {
        const answered = answeredRequest(event.data);
        if (answered) {
          inFlight.get(socket)?.delete(answered);
        }
        if (draining.has(socket)) {
          releaseIfDone(socket);
          return;
        }
        socket.send(event.data as string | ArrayBuffer);
      });
      upstream.addEventListener("close", (event) => {
        const wasDraining = draining.has(socket);
        release(socket);
        if (!wasDraining) {
          socket.close(event.code === 1005 ? 1000 : event.code, event.reason);
        }
      });
      upstream.addEventListener("error", () => {
        socket.close(1011, "upstream error");
      });
    },
    message: (socket: ProxySocket, message: string | Uint8Array) => {
      const request = sentRequest(message);
      if (request) {
        inFlight.get(socket)?.add(request);
      }
      const queue = pending.get(socket);
      if (queue) {
        queue.push(message);
        return;
      }
      upstreams.get(socket)?.send(message);
    },
    close: (socket: ProxySocket) => {
      if (!upstreams.has(socket)) {
        return;
      }
      // A phone drops its connection all the time (a tap on "Yes", then
      // the screen locks or the page changes). Convex drops whatever a
      // socket had running when it closes, and a new page never sends it
      // again, so the answer would be lost though the phone showed it:
      // keep the Convex side open until what the phone sent is answered.
      draining.set(
        socket,
        setTimeout(() => release(socket), DRAIN_MAX_MS)
      );
      releaseIfDone(socket);
    },
  };

  /** Cuts a removed device's sockets at once; how many were live. */
  const revoke = (tokenHash: string): number => {
    let closed = 0;
    for (const socket of [...upstreams.keys()]) {
      if (socket.data.tokenHash !== tokenHash) {
        continue;
      }
      const wasDraining = draining.has(socket);
      release(socket);
      if (!wasDraining) {
        socket.close(REVOKED_CLOSE, "device removed");
        closed += 1;
      }
    }
    return closed;
  };

  /** Closes the live sockets of devices removed since they connected. */
  const sweep = async (): Promise<void> => {
    const hashes = new Set(
      [...upstreams.keys()].map((socket) => socket.data.tokenHash)
    );
    for (const tokenHash of hashes) {
      // biome-ignore lint/performance/noAwaitInLoops: a few devices, one check each.
      const found = await deps.checkDevice(tokenHash);
      cache.set(tokenHash, {
        at: Date.now(),
        deviceId: found?.deviceId ?? null,
      });
      if (!found) {
        log(
          "phone",
          `a removed phone: closed its ${revoke(tokenHash)} live connections`
        );
      }
    }
  };

  /**
   * Drops every bridge at once, draining ones included (the gateway stops:
   * no phone is paired anymore, or the host quits). Waiting out a drain
   * would keep Convex sockets and their timers alive up to DRAIN_MAX_MS.
   */
  const closeAll = (): void => {
    for (const socket of [...upstreams.keys()]) {
      const wasDraining = draining.has(socket);
      release(socket);
      if (!wasDraining) {
        socket.close(1001, "going away");
      }
    }
  };

  return {
    fetch: fetchHandler,
    websocket,
    sweep,
    closeAll,
    openSockets: () => upstreams.size,
  };
};

/** An absolute redirect to the web app, made relative (the phone's origin). */
const relativeLocation = (
  location: string | null,
  webUrl: string
): string | undefined => {
  if (!location?.startsWith(webUrl)) {
    return location ?? undefined;
  }
  return location.slice(webUrl.length) || "/";
};

// ---- the server's lifecycle -------------------------------------------------

interface BunServer {
  stop: (closeActive?: boolean) => void;
}

interface BunLike {
  serve: (options: Record<string, unknown>) => BunServer;
}

export interface PhoneGatewayOptions {
  adminKey: string;
  dataDir: string;
  signIn?: DesktopSignIn;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * Starts the gateway when Convex says it's wanted and stops it when not
 * (polled, like notifications.ts), and publishes where phones reach it.
 * Returns a stop function.
 */
export const watchPhoneGateway = ({
  adminKey,
  dataDir,
  signIn,
}: PhoneGatewayOptions): (() => void) => {
  const gateway = createGateway({
    convexUrl: CONVEX_URL,
    webUrl: WEB_URL,
    signIn,
    checkDevice: async (tokenHash) => {
      const found = await runFunction(adminKey, "phone:checkDevice", {
        tokenHash,
      });
      return isRecord(found) && typeof found.deviceId === "string"
        ? {
            deviceId: found.deviceId,
            lastSeenAt:
              typeof found.lastSeenAt === "number" ? found.lastSeenAt : null,
          }
        : null;
    },
    redeem: async (args) => {
      const result = await runFunction(adminKey, "phone:redeemPairing", args);
      return isRecord(result) && result.ok === true;
    },
    touch: (deviceId) => {
      runFunction(adminKey, "phone:touchDevice", { deviceId }).catch(
        () => undefined
      );
    },
  });
  const bun = (globalThis as unknown as { Bun: BunLike }).Bun;
  let server: BunServer | undefined;
  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  let published = "";
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const start = (cert: { cert: string; key: string }) => {
    server = bun.serve({
      port: PHONE_PORT,
      hostname: "0.0.0.0",
      tls: { cert: cert.cert, key: cert.key },
      idleTimeout: 255,
      fetch: (request: Request, bunServer: UpgradeServer) =>
        gateway.fetch(request, bunServer),
      websocket: gateway.websocket,
    });
    sweepTimer = setInterval(() => {
      gateway
        .sweep()
        .catch((error: unknown) =>
          log("phone", `checking sockets failed: ${errorMessage(error)}`)
        );
    }, SOCKET_SWEEP_MS);
    log("phone", `listening on port ${PHONE_PORT}`);
  };

  const stop = (why: string) => {
    clearInterval(sweepTimer);
    gateway.closeAll();
    server?.stop(true);
    server = undefined;
    log("phone", `stopped listening (${why})`);
  };

  const tick = async (): Promise<void> => {
    let wait = WATCH_MS;
    try {
      const wanted =
        (await runFunction(adminKey, "phone:gatewayWanted", {
          now: Date.now(),
        })) === true;
      // Stopped while asking: never listen again after the host quits.
      if (stopped) {
        return;
      }
      const addresses = gatewayAddresses();
      const cert = loadPhoneCert(
        dataDir,
        addresses.map((entry) => entry.address)
      );
      if (wanted && !server) {
        start(cert);
      } else if (!wanted && server) {
        stop("no phone paired");
      }
      const state = {
        addresses,
        port: PHONE_PORT,
        fingerprint: cert.fingerprint,
        listening: server !== undefined,
      };
      const key = JSON.stringify(state);
      if (key !== published) {
        await runFunction(adminKey, "phone:setGateway", state);
        published = key;
      }
    } catch (error) {
      log("phone", `phone gateway: ${errorMessage(error)}`);
      wait = BACKOFF_MS;
    }
    if (!stopped) {
      timer = setTimeout(tick, wait);
    }
  };
  timer = setTimeout(tick, 0);
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (server) {
      stop("shutting down");
    }
  };
};
