import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refNames } from "../src/browser-guard.ts";
import {
  BROWSER_MCP_PATH,
  BROWSER_NOT_CONNECTED,
  BROWSER_NOT_CONNECTED_TEXT,
  BROWSER_READ_TOOLS,
  BROWSER_SERVER_NAME,
  browserToolOf,
  browserTurn,
  openedSite,
  siteOf,
} from "../src/browser-spec.ts";
import {
  BrowserService,
  browserCandidates,
  browserToken,
  envValue,
  notConnectedError,
  safeOpenUrl,
} from "../src/local/browser.ts";
import {
  ANTIGRAVITY_MCP_FILE,
  CLAUDE_MCP_FILE,
  COPILOT_MCP_FILE,
  CURSOR_MCP_FILE,
  GEMINI_SETTINGS_FILE,
  mcpTurnSetup,
} from "../src/mcp.ts";
import { parseRunMessage, parseRunStart } from "../src/run-spec.ts";
import type { RunHarnessId } from "../src/types.ts";
import { SECRET, startWithBrowser } from "./support/person-chrome.ts";

const URL_ = "http://127.0.0.1:14337/browser/mcp";
const TOKEN = "browser-token-for-tests";

const turn = (_harnessId: RunHarnessId, plan = false) =>
  browserTurn({ access: plan ? "look" : "act", token: TOKEN, url: URL_ });

const fileOf = (harnessId: RunHarnessId, plan = false) => {
  const { server } = turn(harnessId, plan);
  if (!server) {
    throw new Error("no browser server");
  }
  const setup = mcpTurnSetup(harnessId, [server], plan);
  if (!setup) {
    throw new Error("no MCP setup");
  }
  return setup;
};

const jsonOf = (setup: ReturnType<typeof fileOf>, path: string) => {
  const file = setup.files.find((item) => item.path === path);
  if (!file) {
    throw new Error(`no ${path}`);
  }
  return JSON.parse(file.content) as {
    mcpServers: Record<string, Record<string, unknown>>;
  };
};

describe("browser config per harness", () => {
  test("Claude Code gets the browser as an http MCP server with its token", () => {
    const setup = fileOf("claude-code");
    const entry = jsonOf(setup, CLAUDE_MCP_FILE).mcpServers[
      BROWSER_SERVER_NAME
    ];
    expect(entry).toEqual({
      type: "http",
      url: URL_,
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    expect(setup.args).toContain(`--mcp-config=${CLAUDE_MCP_FILE}`);
    // Arbitrary code is never offered.
    expect(setup.args).toContain(
      "--disallowedTools=mcp__browser__browser_run_code_unsafe"
    );
  });

  test("GitHub Copilot, Cursor, Antigravity and Gemini CLI get it in their config files", () => {
    const copilot = jsonOf(fileOf("github-copilot"), COPILOT_MCP_FILE)
      .mcpServers.browser;
    expect(copilot.url).toBe(URL_);
    expect(copilot.tools).toEqual(["*"]);
    const cursor = jsonOf(fileOf("cursor"), CURSOR_MCP_FILE).mcpServers.browser;
    expect(cursor).toEqual({
      url: URL_,
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    const agy = jsonOf(fileOf("antigravity"), ANTIGRAVITY_MCP_FILE).mcpServers
      .browser;
    expect(agy.serverUrl).toBe(URL_);
    const gemini = fileOf("gemini-cli");
    expect(
      jsonOf(gemini, GEMINI_SETTINGS_FILE).mcpServers.browser.httpUrl
    ).toBe(URL_);
    expect(gemini.args).toEqual(["--allowed-mcp-server-names", "browser"]);
  });

  test("Codex gets it as -c flags, the token only in the environment", () => {
    const setup = fileOf("codex");
    expect(setup.args).toContain(`mcp_servers.browser.url="${URL_}"`);
    expect(setup.args.join(" ")).not.toContain(TOKEN);
    expect(Object.values(setup.env ?? {})).toContain(`Bearer ${TOKEN}`);
  });

  test("a read-only turn may only look", () => {
    const { server } = turn("claude-code", true);
    expect(server?.allowedTools).toEqual([...BROWSER_READ_TOOLS]);
    expect(server?.deniedTools).toContain("browser_click");
    expect(server?.deniedTools).toContain("browser_fill_form");
    expect(server?.deniedTools).not.toContain("browser_navigate");
    const claude = mcpTurnSetup("claude-code", server ? [server] : [], true);
    expect(claude?.args.join(" ")).toContain("mcp__browser__browser_type");
    const copilot = jsonOf(fileOf("github-copilot", true), COPILOT_MCP_FILE);
    expect(copilot.mcpServers.browser.tools).toEqual([...BROWSER_READ_TOOLS]);
  });

  test("every harness gets the same server: no per-harness browser modes", () => {
    for (const harnessId of [
      "claude-code",
      "codex",
      "github-copilot",
      "gemini-cli",
    ] as const) {
      const { args, server } = turn(harnessId);
      expect(args).toEqual([]);
      expect(server?.url).toBe(URL_);
    }
  });
});

describe("browser flags on run requests", () => {
  const start = {
    organizationId: "org_1",
    userId: "user-1",
    sessionId: "sess1",
    harnessId: "claude-code",
    repo: { scratch: true },
    gitToken: "",
    env: {},
    prompt: "Check our Instagram.",
    instance: "basic",
  };

  test("start carries browser: true, absent by default, rejects non-booleans", () => {
    const on = parseRunStart({ ...start, browser: true });
    expect(on.ok && on.value.browser).toBe(true);
    const off = parseRunStart(start);
    expect(off.ok && off.value.browser).toBeUndefined();
    expect(parseRunStart({ ...start, browser: "yes" }).ok).toBe(false);
  });

  test("a message can switch it either way", () => {
    const base = {
      organizationId: "org_1",
      userId: "user-1",
      sessionId: "sess1",
      runnerName: "session:sess1",
      text: "go on",
    };
    const off = parseRunMessage({ ...base, browser: false });
    expect(off.ok && off.value.browser).toBe(false);
    const kept = parseRunMessage(base);
    expect(kept.ok && "browser" in kept.value).toBe(false);
  });
});

describe("browser activity", () => {
  test("tool names of every CLI map to the Playwright tool", () => {
    expect(browserToolOf("mcp__browser__browser_navigate")).toBe(
      "browser_navigate"
    );
    expect(browserToolOf("browser.browser_click")).toBe("browser_click");
    expect(browserToolOf("browser/browser_snapshot")).toBe("browser_snapshot");
    expect(browserToolOf("browser_type")).toBe("browser_type");
    expect(browserToolOf("mcp__claude-in-chrome__navigate")).toBe(
      "browser_navigate"
    );
    expect(browserToolOf("Bash")).toBeUndefined();
    expect(browserToolOf("mcp__handoff__report_result")).toBeUndefined();
  });

  test("the site a navigate opened, from a URL or JSON input", () => {
    expect(
      openedSite(
        "mcp__browser__browser_navigate",
        "https://www.instagram.com/shop/"
      )
    ).toBe("instagram.com");
    expect(
      openedSite("browser_navigate", '{"url":"http://127.0.0.1:8080/x"}')
    ).toBe("127.0.0.1:8080");
    expect(openedSite("mcp__browser__browser_click", "https://a.com")).toBe(
      undefined
    );
    expect(siteOf("javascript:alert(1)")).toBeUndefined();
    expect(siteOf("example.org/path")).toBe("example.org");
  });

  test("a sign-in opens only web addresses", () => {
    expect(safeOpenUrl("instagram.com")).toBe("https://instagram.com/");
    expect(safeOpenUrl("file:///etc/passwd")).toBeUndefined();
    expect(safeOpenUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeOpenUrl(42)).toBeUndefined();
  });

  test("browser lookup knows Chrome and Edge on every OS", () => {
    const mac = browserCandidates("darwin", { HOME: "/Users/me" });
    expect(mac[0]?.path).toBe(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    );
    const win = browserCandidates("win32", {
      PROGRAMFILES: "C:\\Program Files",
      "PROGRAMFILES(X86)": "C:\\Program Files (x86)",
    });
    expect(win.map((item) => item.path)).toContain(
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
    );
    const linux = browserCandidates("linux", { PATH: "/usr/bin" });
    expect(linux[0]).toEqual({
      name: "Google Chrome",
      path: "/usr/bin/google-chrome",
    });
  });
});

describe("finding Chrome on Windows", () => {
  test("Chrome and Edge are found from Windows' own variable names", () => {
    // What a Windows process environment holds (mixed case), passed on as a
    // plain object: lookups ignore case.
    const env = {
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)\\",
      LocalAppData: "C:\\Users\\Dana Smith\\AppData\\Local",
    };
    const paths = browserCandidates("win32", env).map((item) => item.path);
    expect(paths[0]).toBe(
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
    );
    expect(paths).toContain(
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
    );
    expect(paths).toContain(
      "C:\\Users\\Dana Smith\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe"
    );
    expect(paths.some((path) => path.includes("\\\\"))).toBe(false);
    expect(envValue({ Path: "C:\\bin" }, "PATH")).toBe("C:\\bin");
    expect(envValue({ PATH: "" }, "PATH")).toBeUndefined();
  });
});

describe("the Browser service", () => {
  const serviceWith = () => {
    const dataDir = mkdtempSync(join(tmpdir(), "handoff-browser-service-"));
    return {
      dataDir,
      service: new BrowserService({
        dataDir,
        serviceSecret: "s",
        extensionPorts: [],
      }),
    };
  };
  const post = (service: BrowserService, token: string, body: unknown) =>
    service.handle(
      new Request(`http://127.0.0.1:1${BROWSER_MCP_PATH}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
      })
    );
  const click = {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "browser_click",
      arguments: {
        element: "Continue",
        effect: "change",
        summary: "pay for the order",
        ask_first: "Paying for anything",
      },
    },
  };

  test("the separate window of before is gone: its settings, state and profile", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "handoff-migrate-"));
    const dir = join(dataDir, "browser");
    mkdirSync(join(dir, "profile", "Default"), { recursive: true });
    writeFileSync(join(dir, "settings.json"), '{"mode":"claude-chrome"}');
    writeFileSync(join(dir, "state.json"), '{"cdpPort":19222}');
    writeFileSync(join(dir, "extension.json"), '{"token":"kept"}');
    const service = new BrowserService({
      dataDir,
      serviceSecret: "s",
      extensionPorts: [],
    });
    expect(service.status()).toEqual({ connected: false, paired: false });
    expect(existsSync(join(dir, "settings.json"))).toBe(false);
    expect(existsSync(join(dir, "state.json"))).toBe(false);
    // The profile goes in the background (it can be large).
    for (
      let tries = 0;
      tries < 50 && existsSync(join(dir, "profile"));
      tries += 1
    ) {
      // biome-ignore lint/performance/noAwaitInLoops: polling
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(existsSync(join(dir, "profile"))).toBe(false);
    // The pairing with the person's Chrome stays.
    expect(existsSync(join(dir, "extension.json"))).toBe(true);
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("refuses unknown tokens; a call the gate refuses is refused first", async () => {
    const { dataDir, service } = serviceWith();
    expect((await post(service, "nope", click))?.status).toBe(401);
    const look = await post(service, browserToken("s", "look"), click);
    const refusal = (await look?.json()) as {
      id: number;
      result: { content: { text: string }[]; isError: boolean };
    };
    expect(refusal.id).toBe(4);
    expect(refusal.result.isError).toBe(true);
    expect(refusal.result.content[0]?.text).toContain("may only look");
    const act = await post(service, browserToken("s", "act"), click);
    const asked = (await act?.json()) as {
      result: { content: { text: string }[] };
    };
    expect(asked.result.content[0]?.text).toContain("Ask me first");
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("with no Browser connected, a call is refused and said so; nothing else opens", async () => {
    const { dataDir, service } = serviceWith();
    const navigate = await post(service, browserToken("s"), {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "browser_navigate",
        arguments: { url: "https://example.com" },
      },
    });
    const body = (await navigate?.json()) as {
      id: number;
      result: {
        _meta: Record<string, unknown>;
        content: { text: string }[];
        isError: boolean;
      };
    };
    expect(body.id).toBe(7);
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0]?.text).toContain(BROWSER_NOT_CONNECTED_TEXT);
    expect(body.result._meta[BROWSER_NOT_CONNECTED]).toBe(true);
    expect(notConnectedError(7)).toBe(JSON.stringify(body));
    rmSync(dataDir, { recursive: true, force: true });
  });

  test("each access level has its own token; the default is the old one", () => {
    const tokens = new Set(
      (["look", "act", "approved"] as const).map((access) =>
        browserToken("s", access)
      )
    );
    expect(tokens.size).toBe(3);
    expect(browserToken("s")).toBe(browserToken("s", "act"));
  });

  test("the Settings check's page answers only on loopback names", async () => {
    const { dataDir, service } = serviceWith();
    const page = await service.handle(
      new Request("http://127.0.0.1:1/browser/extension/check-page")
    );
    expect(page?.status).toBe(200);
    const rebound = await service.handle(
      new Request("http://evil.example:1/browser/extension/check-page")
    );
    expect(rebound?.status).toBe(403);
    rmSync(dataDir, { recursive: true, force: true });
  });
});

// ---- The Browser: real Chrome with the extension, Playwright MCP (no internet)

const PAGE_TITLE = "Handoff Shop";
const PAGE = `<!doctype html><html><head><title>${PAGE_TITLE}</title></head><body><h1>Spring sale</h1><a href="/about">About us</a>
<form action="/search"><input name="q" aria-label="Search"><button>Search</button></form>
<input aria-label="Your name"><button id="hi" onclick="document.title='Hi '+document.getElementById('name').value">Say hi</button>
<button id="go">Continue</button>
<script>
document.querySelectorAll("input")[1].id = "name";
document.getElementById("go").onclick = async () => {
  const response = await fetch("/orders", { method: "POST", body: JSON.stringify({ latte: 2 }) });
  document.title = response.ok ? "Order placed" : "Order failed";
};
</script></body></html>`;

/** Orders the shop page's "Continue" really placed. */
const orders: string[] = [];

const root = mkdtempSync(join(tmpdir(), "handoff-browser-"));
const servers: Server[] = [];
afterAll(() => {
  for (const server of servers) {
    server.close();
  }
  rmSync(root, { recursive: true, force: true });
});

const servePage = async (): Promise<string> => {
  const server = createServer((request, response) => {
    if (request.method === "POST" && request.url === "/orders") {
      orders.push(request.url);
      response.writeHead(201);
      response.end("ok");
      return;
    }
    const search = new URL(request.url ?? "/", "http://x").searchParams.get(
      "q"
    );
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      search === null
        ? PAGE
        : `<!doctype html><title>Results for ${search}</title><p>2 results</p>`
    );
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return `http://127.0.0.1:${port}/`;
};

/** A tiny streamable-HTTP MCP client (what the CLIs speak). */
const mcpClient = (url: string, token: string) => {
  let sessionId: string | undefined;
  let id = 0;
  const post = async (body: Record<string, unknown>) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    sessionId = response.headers.get("mcp-session-id") ?? sessionId;
    const text = await response.text();
    return { status: response.status, text };
  };
  const result = (text: string): Record<string, unknown> => {
    const line = text
      .split("\n")
      .find((item) => item.startsWith("data: "))
      ?.slice("data: ".length);
    return JSON.parse(line ?? text) as Record<string, unknown>;
  };
  return {
    post,
    initialize: async () => {
      id += 1;
      const init = await post({
        id,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "handoff-test", version: "1" },
        },
      });
      await post({ method: "notifications/initialized" });
      return init;
    },
    call: async (name: string, args: Record<string, unknown>) => {
      id += 1;
      const response = await post({
        id,
        method: "tools/call",
        params: { name, arguments: args },
      });
      return result(response.text);
    },
    list: async () => {
      id += 1;
      return result((await post({ id, method: "tools/list" })).text);
    },
  };
};

/** The ref of the element named `name` in a snapshot. */
const refOf = (snapshot: string, name: string): string | undefined =>
  [...refNames(snapshot)].find(([, item]) => item === name)?.[0];

const textOf = (response: Record<string, unknown>): string => {
  const content = (
    response.result as { content?: { text?: string }[] } | undefined
  )?.content;
  return (content ?? []).map((item) => item.text ?? "").join("\n");
};

describe("the Browser (real Chrome + extension + Playwright MCP)", () => {
  test(
    "an agent's MCP calls navigate a local page in the person's Chrome, gated, and save a screenshot",
    async () => {
      const page = await servePage();
      const dataDir = join(root, "data");
      const browser = await startWithBrowser({
        dataDir,
        profileDir: join(root, "person-profile"),
      });
      const { runtime } = browser;
      const secret = SECRET;
      try {
        const admin = (path: string, body: Record<string, unknown> = {}) =>
          fetch(`${runtime.url}${path}`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${secret}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(body),
          }).then(
            (response) => response.json() as Promise<Record<string, unknown>>
          );

        const before = await admin("/browser/status");
        // One browser: the person's Chrome, connected. Nothing to pick.
        expect(before).toMatchObject({
          ok: true,
          connected: true,
          paired: true,
        });
        expect(before).not.toHaveProperty("using");
        expect(before).not.toHaveProperty("mode");

        // Without the browser token: refused.
        const anonymous = await mcpClient(
          `${runtime.url}${BROWSER_MCP_PATH}`,
          "wrong"
        ).initialize();
        expect(anonymous.status).toBe(401);

        const client = mcpClient(
          `${runtime.url}${BROWSER_MCP_PATH}`,
          browserToken(secret)
        );
        expect((await client.initialize()).status).toBe(200);
        const tools = (await client.list()).result as {
          tools: {
            inputSchema: { properties?: object; required?: string[] };
            name: string;
          }[];
        };
        expect(tools.tools.map((tool) => tool.name)).toContain(
          "browser_navigate"
        );
        // Acting tools ask what they do; looking ones don't.
        const click = tools.tools.find((tool) => tool.name === "browser_click");
        expect(click?.inputSchema.required).toContain("effect");
        expect(click?.inputSchema.properties).toHaveProperty("ask_first");
        const navigate = tools.tools.find(
          (tool) => tool.name === "browser_navigate"
        );
        expect(navigate?.inputSchema.properties).not.toHaveProperty("effect");
        const navigated = textOf(
          await client.call("browser_navigate", { url: page })
        );
        expect(navigated).toContain(`Page Title: ${PAGE_TITLE}`);

        const snapshot = textOf(await client.call("browser_snapshot", {}));
        expect(snapshot).toContain("Spring sale");
        expect(snapshot).toContain("About us");
        const ref = (name: string) => refOf(snapshot, name);
        const look = { effect: "look" };
        await client.call("browser_type", {
          element: "Your name",
          target: ref("Your name"),
          text: "Dana",
          ...look,
        });
        expect(
          textOf(
            await client.call("browser_click", {
              element: "Say hi",
              target: ref("Say hi"),
              ...look,
            })
          )
        ).toContain("Page Title: Hi Dana");
        // An acting call says what it does.
        expect(
          textOf(
            await client.call("browser_click", {
              element: "Say hi",
              target: ref("Say hi"),
            })
          )
        ).toContain("Say what browser_click does");
        // "Continue" really places an order: said to only look, it's
        // stopped at the network, whatever the button is called.
        const continued = textOf(
          await client.call("browser_click", {
            element: "Continue",
            target: ref("Continue"),
            ...look,
          })
        );
        expect(continued).toContain("### Held back");
        expect(continued).toContain("POST 127.0.0.1/orders");
        // Declared as a change on the Ask me first list: asked first.
        const asked = textOf(
          await client.call("browser_click", {
            element: "Continue",
            target: ref("Continue"),
            effect: "change",
            summary: "order 2 lattes",
            ask_first: "Paying for anything",
          })
        );
        expect(asked).toContain('Ask me first: "order 2 lattes" on 127.0.0.1');
        expect(orders).toEqual([]);
        // A search is a GET: it goes, said to only look.
        await client.call("browser_type", {
          element: "Search",
          target: ref("Search"),
          text: "oat milk",
          submit: true,
          ...look,
        });
        expect(textOf(await client.call("browser_snapshot", {}))).toContain(
          "Page Title: Results for oat milk"
        );

        // A person said yes: the order goes through.
        const approved = mcpClient(
          `${runtime.url}${BROWSER_MCP_PATH}`,
          browserToken(secret, "approved")
        );
        await approved.initialize();
        await approved.call("browser_navigate", { url: page });
        const again = textOf(await approved.call("browser_snapshot", {}));
        await approved.call("browser_click", {
          element: "Continue",
          target: refOf(again, "Continue"),
          effect: "change",
          summary: "order 2 lattes",
          ask_first: "Paying for anything",
        });
        expect(textOf(await approved.call("browser_snapshot", {}))).toContain(
          "Page Title: Order placed"
        );
        expect(orders).toHaveLength(1);

        const shot = textOf(
          await client.call("browser_take_screenshot", {
            type: "png",
            filename: "shop.png",
          })
        );
        const saved = join(dataDir, "presented", "browser", "shop.png");
        expect(shot).toContain(saved);
        expect(statSync(saved).size).toBeGreaterThan(0);

        // The window's routes and the "Agents use" setting are gone.
        for (const path of ["/browser/open", "/browser/settings"]) {
          // biome-ignore lint/performance/noAwaitInLoops: one route at a time
          const retired = await fetch(`${runtime.url}${path}`, {
            method: "POST",
            headers: { authorization: `Bearer ${secret}` },
            body: JSON.stringify({ mode: "my-chrome" }),
          });
          expect(retired.status).toBe(404);
        }
        expect(existsSync(join(dataDir, "browser", "profile"))).toBe(false);
      } finally {
        await browser.stop();
      }
    },
    { timeout: 120_000 }
  );
});
