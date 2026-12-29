/**
 * Desktop e2e: the runtime's `desktop` MCP server drives a real app on a
 * real desktop (docs/desktop.md), through this computer's own accessibility
 * API: AT-SPI on Linux (Mousepad, a GTK text editor), UI Automation on
 * Windows (Notepad). Nothing about the desktop is faked; the calls are the
 * ones an agent's CLI makes. Checked, in order:
 *
 * 1. desktop_open_app opens the app; desktop_apps lists it.
 * 2. desktop_snapshot reads its window: a text area with a ref.
 * 3. desktop_type types into it; the next snapshot shows the text, and the
 *    window's own title says the document changed (an outside check).
 * 4. While "the person" moves the mouse, the agent's next call waits
 *    (Paused) and goes on once they stop; the text then arrives.
 * 5. Save (a "change" under Ask me first) is refused: the title still says
 *    unsaved.
 * 6. Stop refuses typing until resumed; looking still works.
 * 7. A screenshot of the window is saved.
 *
 * Run (Linux): xvfb-run -a dbus-run-session -- bun apps/desktop/e2e/desktop-apps.ts
 * Run (Windows): bun apps/desktop/e2e/desktop-apps.ts (a signed-in desktop).
 * E2E_OUT: where logs and the screenshot go.
 */
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DesktopState } from "../../../packages/runtime/src/local/desktop.ts";
import {
  DesktopService,
  desktopToken,
} from "../../../packages/runtime/src/local/desktop.ts";
import { installPolyfills } from "../../../packages/runtime/src/local/platform/polyfills.ts";

installPolyfills();

const IS_WINDOWS = process.platform === "win32";
const SECRET = "desktop-e2e-secret";
const APP = IS_WINDOWS ? "notepad" : "mousepad";
const TEXT = "Invoice 42: paid by Dana";
const MORE = " (checked)";
const STEP_TIMEOUT_MS = 30_000;
const POLL_MS = 300;
const PERSON_MS = 2500;
const TEXT_ROLE = /^(?:text|document|edit)$/u;
const REF_LINE =
  /- (?<role>[a-z ]+) "(?<name>[^"]*)"[^\n]*\[ref=(?<ref>d\d+)\]/gu;
const MODIFIED_TITLE = /^\*/u;

const OUT =
  process.env.E2E_OUT ?? mkdtempSync(join(tmpdir(), "handoff-desktop-apps-"));
mkdirSync(OUT, { recursive: true });
if (!IS_WINDOWS) {
  // A fresh profile for the app: no "restore the last session?" dialog.
  for (const name of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]) {
    process.env[name] = join(OUT, "profile", name.toLowerCase());
    mkdirSync(process.env[name] ?? "", { recursive: true });
  }
}

const failures: string[] = [];
const step = (text: string) => {
  process.stdout.write(`\n▶ ${text}\n`);
};
const check = (ok: boolean, what: string) => {
  process.stdout.write(`  ${ok ? "ok" : "✗"}: ${what}\n`);
  if (!ok) {
    failures.push(what);
  }
};
const sleep = (ms: number) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

const states: DesktopState[] = [];
const service = new DesktopService({
  dataDir: OUT,
  serviceSecret: SECRET,
  log: (message) => process.stdout.write(`  [runtime] ${message}\n`),
  onState: (state) => {
    states.push(state);
  },
});
service.setRuntimeUrl("http://127.0.0.1:1");

let rpcId = 0;
/** One MCP tools/call, as an agent's CLI sends it. */
const tool = async (
  name: string,
  args: Record<string, unknown>,
  access: "look" | "act" | "approved" = "act"
): Promise<{ error: boolean; text: string }> => {
  rpcId += 1;
  const response = await service.handle(
    new Request("http://127.0.0.1:1/desktop/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${desktopToken(SECRET, access)}`,
        "content-type": "application/json",
        "mcp-session-id": "e2e",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    })
  );
  const body = (await response?.json()) as {
    result?: { content?: { text?: string }[]; isError?: boolean };
  };
  const text = (body.result?.content ?? [])
    .map((item) => item.text ?? "")
    .join("\n");
  process.stdout.write(
    `  ${name}: ${text.slice(0, 300).replaceAll("\n", " | ")}\n`
  );
  return { text, error: body.result?.isError === true };
};

const refs = (snapshot: string) =>
  [...snapshot.matchAll(REF_LINE)].map((match) => ({
    role: match.groups?.role ?? "",
    name: match.groups?.name ?? "",
    ref: match.groups?.ref ?? "",
  }));

/** The app's window title, read outside Handoff (xdotool / Get-Process). */
const windowTitle = (): string => {
  try {
    if (IS_WINDOWS) {
      return execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          "(Get-Process notepad | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle",
        ],
        { encoding: "utf8" }
      ).trim();
    }
    const ids = execFileSync(
      "xdotool",
      ["search", "--onlyvisible", "--class", APP],
      { encoding: "utf8" }
    )
      .trim()
      .split("\n");
    return execFileSync("xdotool", ["getwindowname", ids.at(-1) ?? ""], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
};

/** "The person" moves the mouse for `ms` (real input on this desktop). */
const personMovesMouse = (ms: number) => {
  if (IS_WINDOWS) {
    const script = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class P { [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e); }'; $end = (Get-Date).AddMilliseconds(${ms}); $i = 0; while ((Get-Date) -lt $end) { $d = if ($i % 2) { 5 } else { -5 }; [P]::mouse_event(1, $d, 0, 0, [UIntPtr]::Zero); $i++; Start-Sleep -Milliseconds 100 }`;
    return spawn("powershell.exe", ["-NoProfile", "-Command", script], {
      stdio: "ignore",
    });
  }
  const moves: string[] = [];
  for (let at = 0; at < ms; at += 100) {
    moves.push(
      `xdotool mousemove ${200 + (at % 400)} ${200 + (at % 300)}; sleep 0.1`
    );
  }
  return spawn("sh", ["-c", moves.join("; ")], { stdio: "ignore" });
};

const waitFor = async (
  what: string,
  ready: () => boolean | Promise<boolean>
) => {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    // biome-ignore lint/performance/noAwaitInLoops: polling until it holds.
    if (await ready()) {
      return;
    }
    await sleep(POLL_MS);
  }
  throw new Error(`timed out waiting for ${what}`);
};

let exitCode = 1;
try {
  const status = await service.status();
  process.stdout.write(`  status: ${JSON.stringify(status)}\n`);
  check(
    status.available === true,
    `the desktop helper works here (${status.reason ?? "ok"})`
  );

  step(`open ${APP} and find it`);
  const opened = await tool("desktop_open_app", {
    name: APP,
    effect: "look",
  });
  check(!opened.error, `desktop_open_app opened ${APP}`);
  let listed = "";
  await waitFor(`${APP} in desktop_apps`, async () => {
    listed = (await tool("desktop_apps", {})).text;
    return listed.toLowerCase().includes(APP);
  });
  check(true, `desktop_apps lists ${APP}`);

  step("read its window and type into it");
  let field: { name: string; ref: string; role: string } | undefined;
  await waitFor("a text area in the snapshot", async () => {
    const snapshot = await tool("desktop_snapshot", { app: APP });
    field = refs(snapshot.text).find((item) => TEXT_ROLE.test(item.role));
    return Boolean(field);
  });
  check(
    Boolean(field),
    `the snapshot has a text area (${field?.role} ${field?.ref})`
  );
  const before = windowTitle();
  const typed = await tool("desktop_type", {
    app: APP,
    ref: field?.ref,
    text: TEXT,
    effect: "look",
  });
  check(
    !typed.error && typed.text.includes(TEXT),
    "the next snapshot shows the typed text"
  );
  let title = "";
  await waitFor("the title to show the change", () => {
    title = windowTitle();
    return MODIFIED_TITLE.test(title);
  }).catch(() => undefined);
  check(
    MODIFIED_TITLE.test(title),
    `the window says the document changed ("${before}" -> "${title}")`
  );

  step("the person moves the mouse: the agent waits, then goes on");
  const person = personMovesMouse(PERSON_MS);
  await sleep(300);
  const started = Date.now();
  const typedMore = await tool("desktop_type", {
    app: APP,
    ref: field?.ref,
    text: `${TEXT}${MORE}`,
    effect: "look",
  });
  const waited = Date.now() - started;
  person.kill();
  check(
    states.some((state) => state.paused),
    'the overlay said "Paused while you use the computer"'
  );
  check(
    waited >= PERSON_MS - 800,
    `the call waited for the person (${waited} ms)`
  );
  check(
    !typedMore.error && typedMore.text.includes(MORE),
    "then it went on: the text arrived"
  );

  step("Save is a change under Ask me first: refused");
  const save = await tool("desktop_press_key", {
    app: APP,
    keys: "ctrl+s",
    effect: "change",
    summary: "save the invoice note",
    ask_first: "Saving files",
  });
  check(
    save.error && save.text.includes('Ask me first: "save the invoice note"'),
    "Save was asked first, not done"
  );
  await sleep(800);
  check(
    MODIFIED_TITLE.test(windowTitle()),
    `the document is still unsaved ("${windowTitle()}")`
  );

  step("Stop");
  service.stopNow();
  const afterStop = await tool("desktop_type", {
    app: APP,
    ref: field?.ref,
    text: "should not appear",
    effect: "look",
  });
  check(
    afterStop.error && afterStop.text.includes("pressed Stop"),
    "typing is refused after Stop"
  );
  const lookAfterStop = await tool("desktop_snapshot", { app: APP });
  check(
    !(lookAfterStop.error || lookAfterStop.text.includes("should not appear")),
    "looking still works, and nothing was typed"
  );
  service.resume();

  step("a screenshot of the window");
  const shot = await tool("desktop_screenshot", { app: APP });
  const path = /\]\((?<path>[^)]+\.png)\)/u.exec(shot.text)?.groups?.path;
  check(
    Boolean(path && existsSync(path)),
    `the screenshot was saved (${path})`
  );
  if (path && existsSync(path)) {
    copyFileSync(path, join(OUT, `desktop-${APP}.png`));
  }

  exitCode = failures.length === 0 ? 0 : 1;
  step(exitCode === 0 ? `PASS (${OUT})` : `FAIL: ${failures.join("; ")}`);
} catch (error) {
  process.stdout.write(
    `\nFAIL: ${error instanceof Error ? error.stack : String(error)}\n`
  );
} finally {
  service.stop();
  try {
    if (IS_WINDOWS) {
      execFileSync("taskkill", ["/IM", "notepad.exe", "/F"], {
        stdio: "ignore",
      });
    } else {
      execFileSync("pkill", ["-x", APP], { stdio: "ignore" });
    }
  } catch {
    // already closed
  }
}
process.exit(exitCode);
