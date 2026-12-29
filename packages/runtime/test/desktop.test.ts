import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STOPPED_WORDS } from "../src/desktop-guard.ts";
import type { DesktopDriver } from "../src/local/desktop/driver.ts";
import type { DesktopState } from "../src/local/desktop.ts";
import { DesktopService, desktopToken } from "../src/local/desktop.ts";
import { installPolyfills } from "../src/local/platform/polyfills.ts";

// The desktop MCP server in the runtime (local/desktop.ts) with a fake
// helper: the token's access level, Ask me first, Stop and the wait while
// the person uses the computer are all enforced before the helper runs.

installPolyfills();

const SECRET = "service-secret-for-tests";
const OVERLAY_URL = /^http:\/\/127\.0\.0\.1:9\/desktop\/overlay\?n=/u;
const root = mkdtempSync(join(tmpdir(), "handoff-desktop-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A computer with one app, a note field, and an idle clock the test sets. */
const fakeComputer = () => {
  const ran: Record<string, unknown>[] = [];
  const computer = { idleMs: 60_000 as number | undefined, note: "" };
  const driver: DesktopDriver = {
    available: () => Promise.resolve({ ok: true }),
    run: (command) => {
      ran.push(command);
      switch (command.cmd) {
        case "idle":
          return Promise.resolve({ ok: true, idleMs: computer.idleMs });
        case "apps":
          return Promise.resolve({
            ok: true,
            apps: [{ name: "Notes", windows: ["Shopping - Notes"] }],
          });
        case "tree":
          return Promise.resolve({
            ok: true,
            app: "Notes",
            nodes: [
              { path: [0], depth: 0, role: "frame", name: "Shopping - Notes" },
              {
                path: [0, 0],
                depth: 1,
                role: "text",
                name: "Note",
                states: ["editable"],
                value: computer.note,
              },
              { path: [0, 1], depth: 1, role: "push button", name: "Save" },
            ],
          });
        case "type":
          computer.note = String(command.text);
          return Promise.resolve({ ok: true, how: "value", input: false });
        case "click":
        case "key":
          return Promise.resolve({ ok: true, input: true });
        default:
          return Promise.resolve({ ok: false, error: "unknown" });
      }
    },
  };
  return { computer, driver, ran };
};

const makeService = (driver: DesktopDriver, states: DesktopState[] = []) => {
  const service = new DesktopService({
    dataDir: root,
    serviceSecret: SECRET,
    driver,
    pollMs: 20,
    pauseMaxMs: 400,
    onState: (state) => {
      states.push(state);
    },
  });
  service.setRuntimeUrl("http://127.0.0.1:9");
  return service;
};

let rpcId = 0;
const mcp = async (
  service: DesktopService,
  token: string,
  method: string,
  params: Record<string, unknown> = {}
) => {
  rpcId += 1;
  const response = await service.handle(
    new Request("http://127.0.0.1:9/desktop/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "mcp-session-id": "s1",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params }),
    })
  );
  if (!response) {
    throw new Error("no response");
  }
  return {
    status: response.status,
    body: (await response.json()) as {
      result?: {
        content?: { text?: string }[];
        isError?: boolean;
        tools?: { name: string }[];
      };
    },
  };
};

const tool = async (
  service: DesktopService,
  token: string,
  name: string,
  args: Record<string, unknown>
) => {
  const { body } = await mcp(service, token, "tools/call", {
    name,
    arguments: args,
  });
  return {
    text: body.result?.content?.map((item) => item.text ?? "").join("\n") ?? "",
    error: body.result?.isError === true,
  };
};

const ACT = desktopToken(SECRET, "act");
const LOOK = desktopToken(SECRET, "look");
const APPROVED = desktopToken(SECRET, "approved");

describe("the desktop MCP server", () => {
  test("no token, no access", async () => {
    const { driver } = fakeComputer();
    const { status } = await mcp(makeService(driver), "nope", "tools/list");
    expect(status).toBe(401);
  });

  test("a look turn lists and may call only the looking tools", async () => {
    const { driver, ran } = fakeComputer();
    const service = makeService(driver);
    const listed = await mcp(service, LOOK, "tools/list");
    expect(listed.body.result?.tools?.map((item) => item.name)).toEqual([
      "desktop_apps",
      "desktop_snapshot",
      "desktop_screenshot",
    ]);
    const typed = await tool(service, LOOK, "desktop_type", {
      app: "Notes",
      text: "milk",
      effect: "look",
    });
    expect(typed.error).toBe(true);
    expect(typed.text).toContain("may only look at apps");
    expect(ran.some((command) => command.cmd === "type")).toBe(false);
  });

  test("an agent reads an app, types by ref and gets the new state back", async () => {
    const { computer, driver } = fakeComputer();
    const states: DesktopState[] = [];
    const service = makeService(driver, states);
    const apps = await tool(service, ACT, "desktop_apps", {});
    expect(apps.text).toContain('- Notes (windows: "Shopping - Notes")');
    const snapshot = await tool(service, ACT, "desktop_snapshot", {
      app: "Notes",
    });
    expect(snapshot.text).toContain('- text "Note" [editable] [ref=d2]');
    const typed = await tool(service, ACT, "desktop_type", {
      app: "Notes",
      ref: "d2",
      text: "Oat milk",
      effect: "look",
    });
    expect(typed.error).toBe(false);
    expect(computer.note).toBe("Oat milk");
    expect(typed.text).toContain('Typed in text "Note" of Notes.');
    expect(typed.text).toContain('[ref=d2]: "Oat milk"');
    expect(states.at(-1)).toMatchObject({ using: "Notes", stopped: false });
  });

  test("a ref from no snapshot is refused", async () => {
    const { driver } = fakeComputer();
    const service = makeService(driver);
    const clicked = await tool(service, ACT, "desktop_click", {
      app: "Notes",
      ref: "d9",
      effect: "look",
    });
    expect(clicked.text).toContain("take a desktop_snapshot first");
  });

  test("Save under Ask me first waits for a yes; the approved turn does it", async () => {
    const { driver, ran } = fakeComputer();
    const service = makeService(driver);
    await tool(service, ACT, "desktop_snapshot", { app: "Notes" });
    const save = {
      app: "Notes",
      ref: "d3",
      effect: "change",
      summary: "save the shopping list",
      ask_first: "Saving files",
    };
    const asked = await tool(service, ACT, "desktop_click", save);
    expect(asked.text).toContain('Ask me first: "save the shopping list"');
    expect(ran.some((command) => command.cmd === "click")).toBe(false);
    await tool(service, APPROVED, "desktop_snapshot", { app: "Notes" });
    const done = await tool(service, APPROVED, "desktop_click", save);
    expect(done.error).toBe(false);
    expect(ran.filter((command) => command.cmd === "click")).toHaveLength(1);
  });

  test("while the person types, the agent waits; it goes on once they stop", async () => {
    const { computer, driver } = fakeComputer();
    const states: DesktopState[] = [];
    const service = makeService(driver, states);
    computer.idleMs = 100;
    setTimeout(() => {
      computer.idleMs = 5000;
    }, 150);
    const started = Date.now();
    const typed = await tool(service, ACT, "desktop_type", {
      app: "Notes",
      text: "eggs",
      effect: "look",
    });
    expect(typed.error).toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(120);
    expect(states.some((state) => state.paused)).toBe(true);
    expect(service.getState().paused).toBe(false);
    expect(computer.note).toBe("eggs");
  });

  test("if the person keeps working, nothing is done", async () => {
    const { computer, driver, ran } = fakeComputer();
    const service = makeService(driver);
    computer.idleMs = 50;
    const typed = await tool(service, ACT, "desktop_type", {
      app: "Notes",
      text: "eggs",
      effect: "look",
    });
    expect(typed.text).toContain("The person is using the computer");
    expect(ran.some((command) => command.cmd === "type")).toBe(false);
  });

  test("Stop refuses every acting call until the person turns it back on", async () => {
    const { driver, ran } = fakeComputer();
    const service = makeService(driver);
    const stopped = await service.handle(
      new Request("http://127.0.0.1:9/desktop/stop", {
        method: "POST",
        headers: { authorization: `Bearer ${SECRET}` },
      })
    );
    expect(await stopped?.json()).toMatchObject({ ok: true, stopped: true });
    const typed = await tool(service, APPROVED, "desktop_type", {
      app: "Notes",
      text: "x",
      effect: "look",
    });
    expect(typed.text).toBe(`### Error\n${STOPPED_WORDS}`);
    expect(ran.some((command) => command.cmd === "type")).toBe(false);
    const look = await tool(service, ACT, "desktop_snapshot", { app: "Notes" });
    expect(look.error).toBe(false);
    service.resume();
    const again = await tool(service, ACT, "desktop_type", {
      app: "Notes",
      text: "x",
      effect: "look",
    });
    expect(again.error).toBe(false);
  });

  test("the overlay needs its nonce and its Stop works", async () => {
    const { driver } = fakeComputer();
    let overlay: string | undefined;
    const service = new DesktopService({
      dataDir: root,
      serviceSecret: SECRET,
      driver,
      onState: (_state, url) => {
        overlay = url;
      },
    });
    service.setRuntimeUrl("http://127.0.0.1:9");
    await tool(service, ACT, "desktop_snapshot", { app: "Notes" });
    expect(overlay).toMatch(OVERLAY_URL);
    const denied = await service.handle(
      new Request("http://127.0.0.1:9/desktop/overlay?n=wrong")
    );
    expect(denied?.status).toBe(403);
    const page = await service.handle(new Request(overlay ?? ""));
    expect(await page?.text()).toContain("Agent is using");
    const nonce = new URL(overlay ?? "").searchParams.get("n") ?? "";
    const stop = await service.handle(
      new Request("http://127.0.0.1:9/desktop/overlay/stop", {
        method: "POST",
        headers: { "x-handoff-overlay": nonce },
      })
    );
    expect(await stop?.json()).toMatchObject({ stopped: true });
    service.stop();
  });
});
