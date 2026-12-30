import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refNames, withDeclaredFields } from "../src/browser-guard.ts";
import type { PageProbe, SigninEvent } from "../src/browser-signin.ts";
import {
  SECRET_PAGE_REFUSAL,
  SIGNIN_NOTE,
  signinAnswerText,
  signinFinished,
  signinRequestOf,
} from "../src/browser-signin.ts";
import {
  BROWSER_MCP_PATH,
  BROWSER_READ_TOOLS,
  BROWSER_SESSION_HEADER,
  BROWSER_SIGNIN_TOOL,
  browserTurn,
} from "../src/browser-spec.ts";
import {
  BrowserService,
  browserCandidates,
  browserToken,
} from "../src/local/browser.ts";
import { startRuntime } from "../src/local/index.ts";
import { mcpTurnSetup } from "../src/mcp.ts";

// ---- The pure part ------------------------------------------------------------

const probe = (over: Partial<PageProbe>): PageProbe => ({
  url: "https://shop.example/login",
  secret: true,
  code: false,
  cookies: "csrf=1",
  ...over,
});

describe("sign-in hand-off rules", () => {
  test("the tool is in every turn's list, look-only turns included", () => {
    expect(BROWSER_READ_TOOLS).toContain(BROWSER_SIGNIN_TOOL);
    const listed = JSON.parse(
      withDeclaredFields(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: { tools: [{ name: "browser_navigate", inputSchema: {} }] },
        })
      )
    ) as {
      result: {
        tools: { inputSchema: { required?: string[] }; name: string }[];
      };
    };
    const tool = listed.result.tools.find(
      (item) => item.name === BROWSER_SIGNIN_TOOL
    );
    expect(tool?.inputSchema.required).toEqual(["site", "reason"]);
  });

  test("a turn tells the proxy its session, and Codex / Gemini wait long enough", () => {
    const { server } = browserTurn({
      access: "act",
      sessionId: "sess_1",
      token: "t",
      url: "http://127.0.0.1:1/browser/mcp",
    });
    expect(server?.headers[BROWSER_SESSION_HEADER]).toBe("sess_1");
    const codex = mcpTurnSetup("codex", server ? [server] : [], false);
    expect(codex?.args).toContain("mcp_servers.browser.tool_timeout_sec=660");
  });

  test("the request needs a site and a reason; the site is cleaned", () => {
    expect(
      signinRequestOf(
        {
          site: "https://www.instagram.com/accounts/login/",
          reason: "to read DMs",
        },
        undefined
      )
    ).toEqual({ site: "instagram.com", reason: "to read DMs" });
    expect(
      signinRequestOf({ reason: "x" }, "https://admin.shopify.com/a")
    ).toEqual({ site: "admin.shopify.com", reason: "x" });
    expect(
      "error" in signinRequestOf({ site: "bank.example" }, undefined)
    ).toBe(true);
  });

  test("finished: session cookies changed, no password or code, page moved on", () => {
    const before = probe({});
    expect(
      signinFinished(
        before,
        probe({
          url: "https://shop.example/orders",
          secret: false,
          cookies: "sid=a",
        })
      )
    ).toBe(true);
    // A 2FA step: a code field still shows.
    expect(
      signinFinished(
        before,
        probe({
          url: "https://shop.example/2fa",
          secret: false,
          code: true,
          cookies: "sid=a",
        })
      )
    ).toBe(false);
    // Moved on without signing in: cookies the same.
    expect(
      signinFinished(
        before,
        probe({ url: "https://shop.example/help", secret: false })
      )
    ).toBe(false);
    // An inline sign-in on the same page: the password field went away.
    expect(
      signinFinished(before, probe({ secret: false, cookies: "sid=b" }))
    ).toBe(true);
  });

  test("each end tells the agent what to do next, never to type a password", () => {
    const declined = signinAnswerText(
      { site: "bank.example", state: "declined" },
      600_000
    );
    expect(declined).toContain("Stop using bank.example");
    expect(
      signinAnswerText({ site: "bank.example", state: "timed-out" }, 600_000)
    ).toContain("within 10 minutes");
    expect(
      signinAnswerText({ site: "bank.example", state: "signed-in" }, 1)
    ).toContain("Go on in the same tab");
  });
});

// ---- A real Playwright MCP server and Chrome, a local site with a sign-in ----

const SECRET = "Orders waiting: 42";
const root = mkdtempSync(join(tmpdir(), "handoff-signin-"));
const servers: Server[] = [];
afterAll(() => {
  for (const server of servers) {
    server.close();
  }
  rmSync(root, { recursive: true, force: true });
});

const LOGIN_PAGE = `<!doctype html><meta charset="utf-8"><title>Sign in · Fern</title><h1>Sign in</h1>
<form method="post" action="/login"><input name="user" aria-label="Email">
<input name="pass" type="password" aria-label="Password"><button>Sign in</button></form>`;

/** /orders needs the session cookie; /login sets it (HttpOnly). */
const serveShop = async (): Promise<string> => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const signedIn = (request.headers.cookie ?? "").includes("sid=ok");
    if (request.method === "POST" && url.pathname === "/login") {
      response.writeHead(302, {
        "set-cookie": "sid=ok; HttpOnly; Path=/; Max-Age=3600",
        location: "/orders",
      });
      response.end();
      return;
    }
    if (url.pathname === "/orders" && !signedIn) {
      response.writeHead(302, { location: "/login" });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      url.pathname === "/orders"
        ? `<!doctype html><title>Orders</title><p>${SECRET}</p>`
        : LOGIN_PAGE
    );
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return `http://127.0.0.1:${port}`;
};

const findChrome = (): string => {
  const found = browserCandidates(process.platform, process.env).find(
    (candidate) => existsSync(candidate.path)
  );
  if (!found) {
    throw new Error("This test needs Chrome, Edge or Chromium installed.");
  }
  return found.path;
};

/** A streamable-HTTP MCP client that sends the turn's session header. */
const client = (url: string, token: string, session: string) => {
  let mcpSession: string | undefined;
  let id = 0;
  const post = async (body: Record<string, unknown>) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        [BROWSER_SESSION_HEADER]: session,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(mcpSession ? { "mcp-session-id": mcpSession } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    mcpSession = response.headers.get("mcp-session-id") ?? mcpSession;
    return await response.text();
  };
  const text = (raw: string): string => {
    const line = raw
      .split("\n")
      .find((item) => item.startsWith("data: "))
      ?.slice("data: ".length);
    const parsed = JSON.parse(line ?? raw) as {
      result?: { content?: { text?: string }[] };
    };
    return (parsed.result?.content ?? [])
      .map((item) => item.text ?? "")
      .join("\n");
  };
  return {
    init: async () => {
      id += 1;
      await post({
        id,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "signin-test", version: "1" },
        },
      });
      await post({ method: "notifications/initialized" });
    },
    call: async (name: string, args: Record<string, unknown>) => {
      id += 1;
      return text(
        await post({
          id,
          method: "tools/call",
          params: { name, arguments: args },
        })
      );
    },
  };
};

/**
 * A call the test waits on later (a held sign-in request). If the test fails
 * first, the runtime's stop cuts it: that must not hide the first failure.
 */
const held = <T>(promise: Promise<T>): Promise<T> => {
  promise.catch(() => undefined);
  return promise;
};

/** How soon the person sees the card after the agent asks. */
const CARD_SHOWS_MS = 3000;

const until = async (what: string, ready: () => boolean, ms = 20_000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (ready()) {
      return;
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
};

describe("the sign-in hand-off (real Chrome + Playwright MCP)", () => {
  test(
    "the agent hits the wall, can't type the password, waits; the person signs in; it reads the page; a second run is signed in",
    async () => {
      const shop = await serveShop();
      const dataDir = join(root, "data");
      const secret = "service-secret-for-tests";
      const runtime = await startRuntime({
        port: 0,
        dataDir,
        serviceSecret: secret,
        credKey: Buffer.alloc(32, 7).toString("base64"),
        convexSiteUrl: "http://127.0.0.1:9",
        skipToolInstall: true,
        hostLogins: false,
        llmGateway: { handle: () => Promise.resolve(undefined) },
        log: (message) => process.env.BROWSER_TEST_LOG && console.log(message),
        browser: {
          executablePath: findChrome(),
          headless: true,
          signinPollMs: 300,
          ownBrowsers: [
            {
              name: "Google Chrome",
              channel: "chrome",
              dir: join(root, "none"),
            },
          ],
        },
      });
      const admin = (body: Record<string, unknown>) =>
        fetch(`${runtime.url}/browser/signin`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${secret}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        }).then(
          (response) => response.json() as Promise<Record<string, unknown>>
        );
      const events: SigninEvent[] = [];
      const stop = runtime.browser.watchSignins("sess_a", (event) => {
        events.push(event);
      });
      try {
        const agent = client(
          `${runtime.url}${BROWSER_MCP_PATH}`,
          browserToken(secret),
          "sess_a"
        );
        await agent.init();
        const wall = await agent.call("browser_navigate", {
          url: `${shop}/orders`,
        });
        expect(wall).toContain("Page Title: Sign in · Fern");
        expect(wall).toContain(SIGNIN_NOTE);
        const login = await agent.call("browser_snapshot", {});
        const password = [...refNames(login)].find(
          ([, name]) => name === "Password"
        )?.[0];
        // Typing a password is never the agent's: refused, nothing typed.
        expect(
          await agent.call("browser_type", {
            element: "Password",
            target: password,
            text: "hunter2",
            effect: "look",
          })
        ).toContain(SECRET_PAGE_REFUSAL);

        // The agent asks; the call waits.
        const asked = held(
          agent.call(BROWSER_SIGNIN_TOOL, {
            site: "127.0.0.1",
            reason: "to read today's orders",
          })
        );
        await until("the waiting card", () => events.length > 0);
        expect(events[0]).toMatchObject({
          state: "waiting",
          reason: "to read today's orders",
        });
        // The person signs in, in the agent's tab (a form post, as a click).
        const page = (
          (await fetch(
            `http://127.0.0.1:${JSON.parse(readFileSync(join(dataDir, "browser", "state.json"), "utf8")).cdpPort}/json/list`
          ).then((response) => response.json())) as {
            url: string;
            webSocketDebuggerUrl: string;
          }[]
        ).find((target) => target.url.endsWith("/login"));
        expect(page).toBeDefined();
        await new Promise<void>((resolve) => {
          const socket = new WebSocket(page?.webSocketDebuggerUrl ?? "");
          socket.addEventListener("open", () => {
            socket.send(
              JSON.stringify({
                id: 1,
                method: "Runtime.evaluate",
                params: {
                  expression:
                    "document.querySelector('[name=user]').value='dana@fern.coffee';document.querySelector('[name=pass]').value='hunter2';document.querySelector('form').submit()",
                },
              })
            );
          });
          socket.addEventListener("message", () => {
            socket.close();
            resolve();
          });
        });
        // Handoff sees it finish (the cookie, the page moved on): it answers.
        const answer = await asked;
        expect(answer).toContain("Handoff saw the sign-in to 127.0.0.1 finish");
        expect(events.at(-1)).toMatchObject({
          state: "signed-in",
          detected: true,
        });
        expect(await agent.call("browser_snapshot", {})).toContain(SECRET);

        // Not now: the agent is told to stop.
        const again = held(
          agent.call(BROWSER_SIGNIN_TOOL, {
            site: "127.0.0.1",
            reason: "again",
          })
        );
        await until(
          "the second card",
          () => events.at(-1)?.state === "waiting"
        );
        expect(
          await admin({ sessionId: "sess_a", answer: "decline" })
        ).toMatchObject({
          found: true,
        });
        expect(await again).toContain("chose not to sign in");
        expect(
          await admin({ sessionId: "sess_a", answer: "done" })
        ).toMatchObject({
          found: false,
        });

        // No loop: asking again for the site in the same run is refused,
        // and the person sees no new card.
        const cards = events.length;
        const repeat = await agent.call(BROWSER_SIGNIN_TOOL, {
          site: "127.0.0.1",
          reason: "please, once more",
        });
        expect(repeat).toContain("You already asked the person to sign in");
        expect(repeat).toContain("they chose not to");
        expect(events).toHaveLength(cards);

        // A new run (the person's next message) may ask again; "I'm signed
        // in" on the card answers at once.
        const next = client(
          `${runtime.url}${BROWSER_MCP_PATH}`,
          browserToken(secret),
          "sess_a"
        );
        await next.init();
        await next.call("browser_navigate", { url: `${shop}/orders` });
        const third = held(
          next.call(BROWSER_SIGNIN_TOOL, {
            site: "127.0.0.1",
            reason: "once more",
          })
        );
        await until("the third card", () => events.at(-1)?.state === "waiting");
        await admin({ sessionId: "sess_a", answer: "done" });
        expect(await third).toContain("The person says they're signed in");

        // A later run: the profile kept the sign-in.
        const later = client(
          `${runtime.url}${BROWSER_MCP_PATH}`,
          browserToken(secret),
          "sess_b"
        );
        await later.init();
        const orders = await later.call("browser_navigate", {
          url: `${shop}/orders`,
        });
        expect(orders).toContain("Page Title: Orders");
        expect(orders).not.toContain(SIGNIN_NOTE);

        // The run ends while one waits: it is cancelled.
        const left = held(
          next.call(BROWSER_SIGNIN_TOOL, {
            site: "127.0.0.1",
            reason: "left",
          })
        );
        // Another run's tab is in front now: the card still shows at once
        // (bringing this tab forward can take Playwright many seconds).
        await until(
          "the last card",
          () => events.at(-1)?.state === "waiting",
          CARD_SHOWS_MS
        );
        stop();
        expect(await left).toContain("cancelled");
        expect(events.at(-1)?.state).toBe("cancelled");
      } finally {
        stop();
        await runtime.stop();
        await new BrowserService({
          dataDir,
          serviceSecret: secret,
        }).closeWindow();
      }
    },
    { timeout: 120_000 }
  );
});
