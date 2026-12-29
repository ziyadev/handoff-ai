import { describe, expect, test } from "bun:test";
import type { BrowserToolCall } from "../src/browser-guard.ts";
import {
  DESKTOP_TOOLS,
  formatTree,
  gateDesktopCall,
  personIsActive,
  QUIET_MS,
  STOPPED_WORDS,
} from "../src/desktop-guard.ts";
import {
  DESKTOP_ACTING_TOOLS,
  DESKTOP_READ_TOOLS,
  desktopToolOf,
  desktopTurn,
  usedApp,
} from "../src/desktop-spec.ts";

// The checks before an agent touches an app on the person's computer
// (desktop-guard.ts, docs/desktop.md): enforced in the runtime, whatever
// the agent's CLI was told.

const call = (
  name: string,
  args: Record<string, unknown>
): BrowserToolCall => ({
  id: 1,
  name,
  args,
});

const act = { access: "act", stopped: false } as const;
const refusalOf = (verdict: ReturnType<typeof gateDesktopCall>): string =>
  "refusal" in verdict ? verdict.refusal : "";

describe("what a turn may do", () => {
  test("looking is always allowed, even in a read-only turn", () => {
    for (const name of DESKTOP_READ_TOOLS) {
      const verdict = gateDesktopCall(call(name, { app: "Excel" }), {
        access: "look",
        stopped: true,
      });
      expect(verdict).toEqual({ acting: false, declaration: {} });
    }
  });

  test("a plan or read-only turn may not act, whatever it declares", () => {
    for (const name of DESKTOP_ACTING_TOOLS) {
      const verdict = gateDesktopCall(
        call(name, { app: "Excel", effect: "look" }),
        { access: "look", stopped: false }
      );
      expect(refusalOf(verdict)).toContain("may only look at apps");
    }
  });

  test("an unknown tool is refused", () => {
    expect(refusalOf(gateDesktopCall(call("desktop_shell", {}), act))).toBe(
      "There is no desktop_shell tool."
    );
  });

  test("an acting call names its app and declares its effect", () => {
    expect(
      refusalOf(gateDesktopCall(call("desktop_click", { ref: "d1" }), act))
    ).toContain("Say which app");
    expect(
      refusalOf(
        gateDesktopCall(call("desktop_click", { app: "Excel", ref: "d1" }), act)
      )
    ).toContain('add effect "look"');
  });

  test("a look goes ahead", () => {
    const verdict = gateDesktopCall(
      call("desktop_type", { app: "Excel", text: "42", effect: "look" }),
      act
    );
    expect(verdict).toEqual({ acting: true, declaration: { effect: "look" } });
  });

  test("a change says what it does", () => {
    expect(
      refusalOf(
        gateDesktopCall(
          call("desktop_press_key", {
            app: "Excel",
            keys: "ctrl+s",
            effect: "change",
          }),
          act
        )
      )
    ).toContain("say what it will do in summary");
  });

  test("a change under an Ask me first line is asked first, then done once a person says yes", () => {
    const save = call("desktop_press_key", {
      app: "Mousepad",
      keys: "ctrl+s",
      effect: "change",
      summary: "save the note",
      ask_first: "Saving files",
    });
    const refusal = refusalOf(gateDesktopCall(save, act));
    expect(refusal).toContain('Ask me first: "save the note" in Mousepad.');
    expect(refusal).toContain('falls under "Saving files"');
    expect(refusal).toContain("Nothing was done.");
    expect(
      gateDesktopCall(save, { access: "approved", stopped: false })
    ).toMatchObject({ acting: true });
  });

  test('a change with ask_first left out asks; "none" goes ahead', () => {
    const send = {
      app: "WhatsApp",
      ref: "d4",
      effect: "change",
      summary: "send the message to Sam",
    };
    expect(
      refusalOf(gateDesktopCall(call("desktop_click", send), act))
    ).toContain("It may be on the person's Ask me first list.");
    expect(
      gateDesktopCall(
        call("desktop_click", { ...send, ask_first: "none" }),
        act
      )
    ).toMatchObject({ acting: true });
  });

  test("after Stop nothing acts, not even an approved step; looking still works", () => {
    const stopped = { access: "approved", stopped: true } as const;
    expect(
      refusalOf(
        gateDesktopCall(
          call("desktop_type", { app: "Excel", text: "1", effect: "look" }),
          stopped
        )
      )
    ).toBe(STOPPED_WORDS);
    expect(
      gateDesktopCall(call("desktop_snapshot", { app: "Excel" }), stopped)
    ).toMatchObject({ acting: false });
  });
});

describe("the person at the computer", () => {
  test("someone who just typed or moved the mouse is using it", () => {
    expect(personIsActive({ idleMs: 200, ownInputAgoMs: undefined })).toBe(
      true
    );
    expect(personIsActive({ idleMs: 200, ownInputAgoMs: 10_000 })).toBe(true);
  });

  test("still for a moment: the agent may act", () => {
    expect(personIsActive({ idleMs: QUIET_MS, ownInputAgoMs: undefined })).toBe(
      false
    );
  });

  test("the agent's own keys and clicks don't count as the person's", () => {
    expect(personIsActive({ idleMs: 300, ownInputAgoMs: 320 })).toBe(false);
    expect(personIsActive({ idleMs: 100, ownInputAgoMs: 900 })).toBe(true);
  });

  test("when the desktop can't tell, it doesn't block", () => {
    expect(personIsActive({ idleMs: undefined, ownInputAgoMs: 5 })).toBe(false);
  });
});

describe("what agents see", () => {
  test("acting tools ask for the app and the declared fields; looking tools don't", () => {
    for (const tool of DESKTOP_TOOLS) {
      const acting = DESKTOP_ACTING_TOOLS.includes(tool.name);
      expect(tool.inputSchema.required.includes("effect")).toBe(acting);
      expect("summary" in tool.inputSchema.properties).toBe(acting);
      expect("ask_first" in tool.inputSchema.properties).toBe(acting);
    }
  });

  test("a snapshot reads like Playwright's, without the layout boxes", () => {
    const { refs, text } = formatTree("Mousepad", [
      { path: [0], depth: 0, role: "frame", name: "Untitled 1 - Mousepad" },
      { path: [0, 0], depth: 1, role: "filler", name: "" },
      { path: [0, 0, 0], depth: 2, role: "menu", name: "File" },
      {
        path: [0, 0, 1],
        depth: 2,
        role: "text",
        name: "",
        states: ["editable", "focused"],
        value: "Invoice 42",
      },
    ]);
    expect(text).toBe(
      [
        '- app "Mousepad"',
        '  - frame "Untitled 1 - Mousepad" [ref=d1]',
        '    - menu "File" [ref=d2]',
        '    - text "" [editable, focused] [ref=d3]: "Invoice 42"',
      ].join("\n")
    );
    expect(refs.get("d3")).toEqual({ path: [0, 0, 1], role: "text", name: "" });
  });

  test("a look turn's server allows only the looking tools", () => {
    const look = desktopTurn({
      access: "look",
      token: "t",
      url: "http://127.0.0.1:1/desktop/mcp",
    });
    expect(look.server.allowedTools).toEqual([...DESKTOP_READ_TOOLS]);
    expect(look.server.deniedTools).toEqual([...DESKTOP_ACTING_TOOLS]);
    const acting = desktopTurn({ access: "act", token: "t", url: "u" });
    expect(acting.server.allowedTools).toBeUndefined();
    expect(acting.server.headers.Authorization).toBe("Bearer t");
  });

  test("transcript tool names and the app they used", () => {
    expect(desktopToolOf("mcp__desktop__desktop_click")).toBe("desktop_click");
    expect(desktopToolOf("mcp__browser__browser_click")).toBeUndefined();
    expect(
      usedApp("mcp__desktop__desktop_type", '{"app":"Excel","text":"1"}')
    ).toBe("Excel");
    expect(
      usedApp("mcp__desktop__desktop_open_app", '{"name":"Notepad"}')
    ).toBe("Notepad");
    expect(usedApp("Bash", '{"app":"x"}')).toBeUndefined();
  });
});
