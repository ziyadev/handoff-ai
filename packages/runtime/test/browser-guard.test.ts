import { describe, expect, test } from "bun:test";
import {
  gateToolCall,
  pageUrlOf,
  refNames,
  responseText,
  riskyAction,
  snapshotFilesOf,
  tabsOf,
  toolCallsOf,
  toolError,
  typedInto,
} from "../src/browser-guard.ts";
import {
  BROWSER_ALL_TOOLS,
  BROWSER_READ_TOOLS,
  browserAccessOf,
  browserTurn,
  PERSON_APPROVED_MARK,
} from "../src/browser-spec.ts";

const SNAPSHOT = `### Page
- Page URL: https://www.instagram.com/p/abc/
- Page Title: Instagram
### Snapshot r3
\`\`\`yaml
- generic [ref=f1e1]:
  - textbox "Add a comment…" [ref=f1e20]
  - button "Post" [disabled] [ref=f1e21]
  - button "Log In" [ref=f1e22]
  - link "Checkout" [ref=f1e23] [cursor=pointer]
  - button "Say \\"hi\\"" [ref=e9]
\`\`\``;

const names = refNames(SNAPSHOT);
const call = (name: string, args: Record<string, unknown> = {}) => ({
  id: 7,
  name,
  args,
});

describe("what the browser proxy lets through", () => {
  test("snapshot refs map to the names a person sees", () => {
    expect(names.get("f1e21")).toBe("Post");
    expect(names.get("f1e23")).toBe("Checkout");
    expect(names.get("e9")).toBe('Say "hi"');
    expect(names.has("f1e1")).toBe(false);
    expect(pageUrlOf(SNAPSHOT)).toBe("https://www.instagram.com/p/abc/");
  });

  test("paying, posting and deleting need a person; logging in doesn't", () => {
    expect(riskyAction("Pay now")).toBe("paying");
    expect(riskyAction("Place order")).toBe("paying");
    expect(riskyAction("Check out")).toBe("paying");
    expect(riskyAction("Post")).toBe("posting or sending");
    expect(riskyAction("Send message")).toBe("posting or sending");
    expect(riskyAction("Delete post")).toBe("deleting");
    expect(riskyAction("Log In")).toBeUndefined();
    expect(riskyAction("Posts")).toBeUndefined();
    expect(riskyAction("Search")).toBeUndefined();
  });

  test("an act turn is stopped before clicking Post, by the page's name even when the agent says 'e21'", () => {
    const context = { access: "act" as const, names };
    const byRef = gateToolCall(
      call("browser_click", { element: "the blue button", target: "f1e21" }),
      context
    );
    expect(byRef).toContain('Stopped before clicking "Post"');
    expect(byRef).toContain("request_approval");
    expect(
      gateToolCall(
        call("browser_click", { element: "Log In", target: "f1e22" }),
        context
      )
    ).toBeUndefined();
    expect(
      gateToolCall(call("browser_click", { element: "Pay now" }), context)
    ).toContain("paying");
  });

  test("a typed comment sent with Enter is posting", () => {
    const context = { access: "act" as const, names };
    expect(
      gateToolCall(
        call("browser_type", { target: "f1e20", text: "Nice!", submit: true }),
        context
      )
    ).toContain("posting or sending");
    // Typing alone (no Enter) is fine; the Post click is what's stopped.
    expect(
      gateToolCall(
        call("browser_type", { target: "f1e20", text: "Nice!" }),
        context
      )
    ).toBeUndefined();
    const typed = typedInto(
      call("browser_type", { target: "f1e20", text: "Nice!" }),
      names
    );
    expect(typed).toBe("Add a comment…");
    expect(
      gateToolCall(call("browser_press_key", { key: "Enter" }), {
        ...context,
        lastTyped: typed,
      })
    ).toContain("pressing Enter");
    // Enter in a search box isn't posting.
    expect(
      gateToolCall(call("browser_press_key", { key: "Enter" }), {
        ...context,
        lastTyped: "Search",
      })
    ).toBeUndefined();
  });

  test("the turn a person's yes started does the step", () => {
    expect(
      gateToolCall(call("browser_click", { target: "f1e21" }), {
        access: "approved",
        names,
      })
    ).toBeUndefined();
  });

  test("a look turn may only look, whatever its CLI allows", () => {
    const context = { access: "look" as const, names };
    for (const tool of BROWSER_ALL_TOOLS) {
      const refusal = gateToolCall(call(tool), context);
      if (BROWSER_READ_TOOLS.includes(tool)) {
        expect(refusal).toBeUndefined();
      } else {
        expect(refusal).toBeString();
      }
    }
  });

  test("arbitrary code is never run, whatever the access", () => {
    for (const access of ["look", "act", "approved"] as const) {
      expect(
        gateToolCall(call("browser_run_code_unsafe"), { access, names })
      ).toContain("not available");
    }
  });

  test("tool calls, tabs and results are read from the wire format", () => {
    expect(
      toolCallsOf(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "browser_click", arguments: { target: "e1" } },
        })
      )
    ).toEqual([{ id: 3, name: "browser_click", args: { target: "e1" } }]);
    expect(toolCallsOf('{"jsonrpc":"2.0","method":"tools/list"}')).toEqual([]);
    expect(toolCallsOf("not json")).toBeUndefined();
    expect(
      tabsOf(
        "### Result\n- 0: [Handoff browser](http://127.0.0.1:1/browser/start)\n- 1: (current) [](about:blank)"
      )
    ).toEqual([
      {
        index: 0,
        current: false,
        title: "Handoff browser",
        url: "http://127.0.0.1:1/browser/start",
      },
      { index: 1, current: true, title: "", url: "about:blank" },
    ]);
    const sse = `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "hello" }] } })}\n\n`;
    expect(responseText(sse)).toBe("hello");
    expect(responseText(toolError(1, "no"))).toBe("### Error\nno");
    expect(
      snapshotFilesOf("- [Snapshot](/data/presented/browser/x/page-1.yml)")
    ).toEqual(["/data/presented/browser/x/page-1.yml"]);
  });

  test("a turn's access: plan or read-only looks; a person's yes approves", () => {
    expect(browserAccessOf({ lookOnly: true, prompt: "" })).toBe("look");
    expect(
      browserAccessOf({ lookOnly: true, prompt: PERSON_APPROVED_MARK })
    ).toBe("look");
    expect(browserAccessOf({ lookOnly: false, prompt: "carry on" })).toBe(
      "act"
    );
    expect(
      browserAccessOf({
        lookOnly: false,
        prompt: `Dana said yes to: "post it". Go ahead. ${PERSON_APPROVED_MARK}`,
      })
    ).toBe("approved");
    expect(
      browserTurn({ access: "approved", token: "t", url: "u" }).server
        ?.deniedTools
    ).toEqual(["browser_run_code_unsafe"]);
  });
});
