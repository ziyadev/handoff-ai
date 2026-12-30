import { describe, expect, test } from "bun:test";
import {
  gateToolCall,
  heldWords,
  isGraphqlRead,
  pageUrlOf,
  refNames,
  requestVerdict,
  responseText,
  siteKeyOf,
  snapshotFilesOf,
  tabsOf,
  toolCallsOf,
  toolError,
  withDeclaredFields,
  withInlinedFiles,
  withNote,
  withoutDeclaredFields,
} from "../src/browser-guard.ts";
import {
  BROWSER_ACTING_TOOLS,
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

const act = { access: "act" as const, site: "shop.example" };
const look = { effect: "look" };
const order = {
  effect: "change",
  summary: "order 2 lattes",
  ask_first: "Paying for anything",
};

describe("what the browser proxy lets through", () => {
  test("snapshot refs map to the names a person sees (for the banner)", () => {
    expect(names.get("f1e21")).toBe("Post");
    expect(names.get("e9")).toBe('Say "hi"');
    expect(names.has("f1e1")).toBe(false);
    expect(pageUrlOf(SNAPSHOT)).toBe("https://www.instagram.com/p/abc/");
  });

  test("an acting call says what it does; looking calls don't need to", () => {
    expect(BROWSER_ACTING_TOOLS).toContain("browser_click");
    expect(BROWSER_ACTING_TOOLS).toContain("browser_evaluate");
    expect(BROWSER_ACTING_TOOLS).not.toContain("browser_navigate");
    expect(gateToolCall(call("browser_click"), act)).toMatchObject({
      refusal: expect.stringContaining("Say what browser_click does"),
    });
    expect(gateToolCall(call("browser_navigate"), act)).toEqual({
      watch: false,
    });
  });

  test("a look is watched at the network; button names don't matter", () => {
    for (const element of ["Continue", "Weiter", "e21", "Pay now"]) {
      expect(
        gateToolCall(call("browser_click", { element, ...look }), act)
      ).toEqual({ watch: true });
    }
    // A request of its own bypasses the page: only GET may say "look".
    expect(
      gateToolCall(
        call("browser_network_request", { method: "POST", ...look }),
        act
      )
    ).toHaveProperty("refusal");
  });

  test("typing without submitting commits nothing: not watched", () => {
    expect(
      gateToolCall(call("browser_type", { text: "hi", ...look }), act)
    ).toEqual({ watch: false });
    expect(
      gateToolCall(call("browser_fill_form", { fields: [], ...look }), act)
    ).toEqual({ watch: false });
    expect(
      gateToolCall(
        call("browser_type", { text: "hi", submit: true, ...look }),
        act
      )
    ).toEqual({ watch: true });
    expect(
      gateToolCall(call("browser_press_key", { key: "Enter", ...look }), act)
    ).toEqual({ watch: true });
  });

  test("what a page tried to send comes as a note on the answer", () => {
    const answer = JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      result: { content: [{ type: "text", text: "### Page" }] },
    });
    const note = heldWords("browser_click", [
      { method: "POST", resourceType: "XHR", url: "https://shop.example/log" },
    ]);
    expect(note).toContain("### Held back");
    expect(
      responseText(withNote(`event: message\ndata: ${answer}\n\n`, note))
    ).toBe(`### Page\n${note}`);
  });

  test("a change under an Ask me first line asks; 'none' goes ahead", () => {
    const asked = gateToolCall(call("browser_click", order), act);
    expect(asked).toMatchObject({
      refusal: expect.stringContaining(
        'Ask me first: "order 2 lattes" on shop.example. It falls under "Paying for anything"'
      ),
    });
    // Left out, it asks (Handoff's askFirstCheck rule).
    expect(
      gateToolCall(
        call("browser_click", { effect: "change", summary: "post it" }),
        act
      )
    ).toHaveProperty("refusal");
    expect(
      gateToolCall(call("browser_click", { ...order, ask_first: "none" }), act)
    ).toEqual({ watch: false });
    // A change says what it is.
    expect(
      gateToolCall(call("browser_click", { effect: "change" }), act)
    ).toMatchObject({ refusal: expect.stringContaining("summary") });
  });

  test("the turn a person's yes started does the step", () => {
    expect(
      gateToolCall(call("browser_click", order), {
        access: "approved",
      })
    ).toEqual({ watch: false });
    // ...and isn't watched for its looks either.
    expect(
      gateToolCall(call("browser_click", look), { access: "approved" })
    ).toEqual({ watch: false });
  });

  test("a look turn may only look, whatever its CLI allows", () => {
    for (const tool of BROWSER_ALL_TOOLS) {
      const verdict = gateToolCall(call(tool, look), { access: "look" });
      expect("refusal" in verdict).toBe(!BROWSER_READ_TOOLS.includes(tool));
    }
  });

  test("arbitrary code is never run, whatever the access", () => {
    for (const access of ["look", "act", "approved"] as const) {
      expect(
        gateToolCall(call("browser_run_code_unsafe"), { access })
      ).toMatchObject({ refusal: expect.stringContaining("not available") });
    }
  });

  test("while a look runs, what changes state is held; reads and beacons go", () => {
    const page = "https://shop.example/checkout";
    const verdict = (request: Partial<Parameters<typeof requestVerdict>[0]>) =>
      requestVerdict({
        method: "POST",
        resourceType: "Fetch",
        url: "https://shop.example/api/orders",
        pageUrl: page,
        ...request,
      });
    expect(verdict({ method: "GET" })).toBe("pass");
    expect(verdict({ method: "HEAD" })).toBe("pass");
    expect(verdict({})).toBe("hold");
    expect(verdict({ method: "PUT" })).toBe("hold");
    expect(verdict({ method: "DELETE" })).toBe("hold");
    // A form posted by a "Continue" button.
    expect(verdict({ resourceType: "Document" })).toBe("hold");
    // A payment call to another site.
    expect(verdict({ url: "https://api.payments.example/charge" })).toBe(
      "hold"
    );
    // Analytics beacons to another site: the page can't read an answer.
    expect(
      verdict({ resourceType: "Ping", url: "https://stats.tracker.example/c" })
    ).toBe("pass");
    // A beacon to the shop itself is held like any other send.
    expect(verdict({ resourceType: "Ping" })).toBe("hold");
    // Reads sent as POST (GraphQL).
    expect(
      verdict({ postData: JSON.stringify({ query: "query Feed { posts }" }) })
    ).toBe("pass");
    expect(
      verdict({ postData: "doc_id=1&fb_api_req_friendly_name=ProfileQuery" })
    ).toBe("pass");
    expect(
      verdict({
        postData: JSON.stringify({ query: "mutation { like(id: 1) }" }),
      })
    ).toBe("hold");
    expect(
      verdict({ postData: "doc_id=2&fb_api_req_friendly_name=CommentMutation" })
    ).toBe("hold");
  });

  test("GraphQL reads, and sites, are told apart by their shape", () => {
    expect(isGraphqlRead(undefined)).toBe(false);
    expect(isGraphqlRead('{"query":"{ me { name } }"}')).toBe(true);
    expect(
      isGraphqlRead('[{"query":"query A { a }"},{"query":"mutation B { b }"}]')
    ).toBe(false);
    expect(isGraphqlRead("name=Dana&message=hi")).toBe(false);
    expect(siteKeyOf("www.instagram.com")).toBe("instagram.com");
    expect(siteKeyOf("shop.example.co.uk")).toBe("example.co.uk");
    expect(siteKeyOf("127.0.0.1")).toBe("127.0.0.1");
    expect(
      heldWords("browser_click", [
        {
          method: "POST",
          resourceType: "Fetch",
          url: "https://www.shop.example/orders?x=1",
        },
      ])
    ).toContain("(POST shop.example/orders)");
  });

  test("tools/list asks for the declaration; calls drop it for Playwright", () => {
    const list = JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      result: {
        tools: [
          {
            name: "browser_click",
            inputSchema: {
              type: "object",
              properties: { target: {} },
              required: ["target"],
            },
          },
          {
            name: "browser_snapshot",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      },
    });
    const sse = `event: message\ndata: ${list}\n\n`;
    const [line] = withDeclaredFields(sse)
      .split("\n")
      .filter((item) => item.startsWith("data: "));
    const {
      result: { tools },
    } = JSON.parse(line?.slice(6) ?? "{}");
    expect(tools[0].inputSchema.required).toEqual(["target", "effect"]);
    expect(Object.keys(tools[0].inputSchema.properties)).toEqual([
      "target",
      "effect",
      "summary",
      "ask_first",
    ]);
    expect(tools[1].inputSchema.properties).toEqual({});
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "browser_click", arguments: { target: "e1", ...order } },
    });
    expect(JSON.parse(withoutDeclaredFields(body)).params.arguments).toEqual({
      target: "e1",
    });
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

describe("withInlinedFiles", () => {
  const answer = (text: string) =>
    JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      result: { content: [{ type: "text", text }] },
    });
  const saved = "/data/presented/browser/ab12/page-1.yml";
  const read = (path: string) =>
    path === saved ? '- button "Show order" [ref=e4]\n' : undefined;

  test("puts a linked snapshot file in the answer (plain and SSE)", () => {
    const body = answer(`### Snapshot r1\n- [Snapshot](${saved})`);
    const plain = responseText(withInlinedFiles(body, read));
    expect(plain).toContain('button "Show order" [ref=e4]');
    expect(plain).toContain("```yaml");
    expect(plain).not.toContain(`](${saved})`);
    const sse = responseText(
      withInlinedFiles(`event: message\ndata: ${body}\n\n`, read)
    );
    expect(sse).toContain('button "Show order" [ref=e4]');
  });

  test("leaves a link it may not read as it was", () => {
    const body = answer("- [Snapshot](/etc/passwd.yml)");
    expect(responseText(withInlinedFiles(body, read))).toBe(
      "- [Snapshot](/etc/passwd.yml)"
    );
  });
});
