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
  chromeArgs,
  chromeEnv,
  devToolsActivePort,
  envValue,
  findOwnBrowser,
  ownBrowserDirs,
  safeOpenUrl,
} from "../src/local/browser.ts";
import { startRuntime } from "../src/local/index.ts";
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

  test("Open Handoff browser opens only web addresses", () => {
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

describe("the Handoff browser on Windows", () => {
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

  test("a profile path with spaces stays one unquoted argument", () => {
    const profileDir =
      "C:\\Users\\Dana Smith\\AppData\\Roaming\\Handoff\\browser\\profile";
    const args = chromeArgs({
      headless: false,
      port: 19_222,
      profileDir,
      root: false,
      url: "https://example.com/a b",
    });
    expect(args[0]).toBe(`--user-data-dir=${profileDir}`);
    expect(args).toContain("--remote-debugging-port=19222");
    expect(args.some((arg) => arg.includes('"'))).toBe(false);
    expect(args).not.toContain("--headless=new");
    expect(args).not.toContain("--no-sandbox");
    expect(args.at(-1)).toBe("https://example.com/a b");
    const headless = chromeArgs({
      headless: true,
      port: 1,
      profileDir,
      root: true,
    });
    expect(headless).toContain("--headless=new");
    expect(headless).toContain("--no-sandbox");
    expect(headless.at(-1)).toBe("about:blank");
  });

  test("Chrome gets the user profile its LOCALAPPDATA belongs to", () => {
    // Handoff's environment may point USERPROFILE at a home without
    // AppData\\Local: Chrome would then take --user-data-dir for its default
    // profile and refuse remote debugging.
    const env = {
      Path: "C:\\Windows",
      USERPROFILE: "D:\\sandbox\\home",
      LOCALAPPDATA: "C:\\Users\\Dana Smith\\AppData\\Local",
    };
    const out = chromeEnv("win32", env);
    expect(out.USERPROFILE).toBe("C:\\Users\\Dana Smith");
    expect(out.Path).toBe("C:\\Windows");
    expect(out.LOCALAPPDATA).toBe(env.LOCALAPPDATA);
    const mixed = chromeEnv("win32", {
      UserProfile: "D:\\x",
      LocalAppData: "C:\\Users\\me\\AppData\\Local\\",
    });
    expect(mixed).toEqual({
      LocalAppData: "C:\\Users\\me\\AppData\\Local\\",
      USERPROFILE: "C:\\Users\\me",
    });
    // A LOCALAPPDATA of another shape, or another OS: left as it is.
    const odd = { USERPROFILE: "D:\\x", LOCALAPPDATA: "E:\\Local" };
    expect(chromeEnv("win32", odd)).toBe(odd);
    const linux = { HOME: "/home/me" };
    expect(chromeEnv("linux", linux)).toBe(linux);
  });

  test("DevToolsActivePort is read with either line ending", () => {
    expect(devToolsActivePort("19222\n/devtools/browser/abc")).toBe(19_222);
    expect(devToolsActivePort("19223\r\n/devtools/browser/abc\r\n")).toBe(
      19_223
    );
    expect(devToolsActivePort("")).toBeUndefined();
    expect(devToolsActivePort("0\n")).toBeUndefined();
    expect(devToolsActivePort("not a port")).toBeUndefined();
  });
});

describe("Handoff picks the browser", () => {
  const listen = async (): Promise<{ port: number; server: Server }> => {
    const server = createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    return {
      server,
      port: typeof address === "object" && address ? address.port : 0,
    };
  };

  test("the person's Chrome profile folders are known on every OS", () => {
    expect(ownBrowserDirs("darwin", {}, "/Users/dana")[0]).toEqual({
      name: "Google Chrome",
      channel: "chrome",
      dir: "/Users/dana/Library/Application Support/Google/Chrome",
    });
    expect(
      ownBrowserDirs(
        "win32",
        { LocalAppData: "C:\\Users\\dana\\AppData\\Local" },
        "C:\\Users\\dana"
      ).map((item) => item.channel)
    ).toEqual(["chrome", "msedge"]);
    expect(ownBrowserDirs("linux", {}, "/home/dana")[0]?.dir).toBe(
      "/home/dana/.config/google-chrome"
    );
  });

  test("their own Chrome when it allows remote debugging, else the Handoff window", async () => {
    const dir = mkdtempSync(join(tmpdir(), "handoff-own-chrome-"));
    const edge = mkdtempSync(join(tmpdir(), "handoff-own-edge-"));
    const { port, server } = await listen();
    try {
      const chrome = { name: "Google Chrome", channel: "chrome" as const, dir };
      const msedge = {
        name: "Microsoft Edge",
        channel: "msedge" as const,
        dir: edge,
      };
      // No DevToolsActivePort: remote debugging is off.
      expect(await findOwnBrowser([chrome, msedge])).toBeUndefined();
      // Edge allows it (its port answers): Edge.
      writeFileSync(
        join(edge, "DevToolsActivePort"),
        `${port}\n/devtools/browser/x`
      );
      expect((await findOwnBrowser([chrome, msedge]))?.channel).toBe("msedge");
      // A stale file whose port is closed doesn't count.
      writeFileSync(join(dir, "DevToolsActivePort"), "1\n/devtools/browser/y");
      expect((await findOwnBrowser([chrome, msedge]))?.channel).toBe("msedge");

      const dataDir = mkdtempSync(join(tmpdir(), "handoff-pick-"));
      const service = new BrowserService({
        dataDir,
        serviceSecret: "s",
        executablePath: null,
        ownBrowsers: [chrome, msedge],
      });
      const status = await service.status();
      expect(status).toMatchObject({ using: "yours", yours: "Microsoft Edge" });
      // Agents still get the one browser server, whichever browser it drives.
      expect(service.turn("act").server?.name).toBe(BROWSER_SERVER_NAME);

      server.close();
      const later = new BrowserService({
        dataDir,
        serviceSecret: "s",
        executablePath: null,
        ownBrowsers: [chrome, msedge],
      });
      expect(await later.status()).toMatchObject({
        using: "handoff",
        yours: null,
      });
      rmSync(dataDir, { recursive: true, force: true });
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(edge, { recursive: true, force: true });
    }
  });

  test("the retired 'Agents use' setting is cleared on start", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "handoff-migrate-"));
    mkdirSync(join(dataDir, "browser"), { recursive: true });
    const settings = join(dataDir, "browser", "settings.json");
    writeFileSync(settings, JSON.stringify({ mode: "claude-chrome" }));
    const service = new BrowserService({
      dataDir,
      serviceSecret: "s",
      executablePath: null,
    });
    expect(service).toBeDefined();
    expect(existsSync(settings)).toBe(false);
    rmSync(dataDir, { recursive: true, force: true });
  });
});

// ---- A real Playwright MCP server driving a real Chrome (no internet) -------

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

const findChrome = (): string => {
  const found = browserCandidates(process.platform, process.env).find(
    (candidate) => existsSync(candidate.path)
  );
  if (!found) {
    throw new Error(
      "This test needs Chrome, Edge or Chromium installed (CI's ubuntu-latest has Chrome)."
    );
  }
  return found.path;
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

describe("the Handoff browser (real Chrome + Playwright MCP)", () => {
  test(
    "an agent's MCP calls open the window lazily, navigate a local page and save a screenshot",
    async () => {
      const page = await servePage();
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
          ownBrowsers: [
            {
              name: "Google Chrome",
              channel: "chrome",
              dir: join(root, "no-user-chrome"),
            },
          ],
        },
      });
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
        // No browser of the person's allows remote debugging here: the
        // Handoff window it is.
        expect(before).toMatchObject({
          ok: true,
          using: "handoff",
          yours: null,
          running: false,
        });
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
        // Listing tools doesn't open a window; the first tool call does.
        expect((await admin("/browser/status")).running).toBe(false);

        const navigated = textOf(
          await client.call("browser_navigate", { url: page })
        );
        expect(navigated).toContain(`Page Title: ${PAGE_TITLE}`);
        expect((await admin("/browser/status")).running).toBe(true);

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

        // "Open Handoff browser" with the window open: a new tab.
        const opened = await admin("/browser/open", { url: page });
        expect(opened).toMatchObject({ ok: true, running: true });

        // The login profile lives in Handoff's data dir.
        expect(existsSync(join(dataDir, "browser", "profile"))).toBe(true);

        // The "Agents use" setting is gone: nothing to pick.
        const retired = await fetch(`${runtime.url}/browser/settings`, {
          method: "POST",
          headers: { authorization: `Bearer ${secret}` },
          body: JSON.stringify({ mode: "my-chrome" }),
        });
        expect(retired.status).toBe(404);
      } finally {
        await runtime.stop();
        const service = new BrowserService({
          dataDir,
          serviceSecret: secret,
        });
        await service.closeWindow();
      }
    },
    { timeout: 120_000 }
  );
});
