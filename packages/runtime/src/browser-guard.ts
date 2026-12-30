/**
 * What the runtime's browser proxy checks (docs/browser.md), the pure part
 * (tests import it). No word lists: nothing here reads button labels.
 *
 * - A `look` turn (plan mode, a read-only role) may only call
 *   `BROWSER_READ_TOOLS`, whatever its CLI's own tool lists say.
 * - Every acting call (click, type, keys, forms, script...) declares its
 *   `effect` ("look" or "change"); a change also says what it does
 *   (`summary`) and which of the person's Ask me first lines it falls under
 *   (`ask_first`, "none" when none), as Handoff's other gated tools do. A
 *   change under a line (or left out) is stopped and asked through
 *   request_approval; the turn a person's yes starts (`approved`) does it.
 * - While a call that said "look" runs, the page may not send anything
 *   that changes state (`requestVerdict`, enforced over CDP in
 *   local/browser-network.ts): a "Continue" button that places an order is
 *   stopped whatever it is called, and so is a click made from a script;
 *   the call's answer gets a note saying what was held back.
 */

import { SIGNIN_TOOL } from "./browser-signin.ts";
import type { BrowserAccess } from "./browser-spec.ts";
import {
  BROWSER_ACTING_TOOLS,
  BROWSER_DENIED_TOOLS,
  BROWSER_READ_TOOLS,
  BROWSER_SIGNIN_TOOL,
} from "./browser-spec.ts";

export interface BrowserToolCall {
  args: Record<string, unknown>;
  id: unknown;
  name: string;
}

const REF_LINE =
  /-\s+[a-z]+\s+"(?<name>(?:[^"\\]|\\.)*)"[^\n]*?\[ref=(?<ref>[A-Za-z0-9]+)\]/gu;

/** `ref` → accessible name, from a snapshot (`- button "Post" [ref=e12]`). */
export const refNames = (text: string): Map<string, string> => {
  const names = new Map<string, string>();
  for (const match of text.matchAll(REF_LINE)) {
    const { name, ref } = match.groups ?? {};
    if (name && ref) {
      names.set(ref, name.replaceAll('\\"', '"'));
    }
  }
  return names;
};

const PAGE_URL = /^- Page URL: (?<url>\S+)/mu;

/** The page a tool response says the agent is on (`- Page URL: …`). */
export const pageUrlOf = (text: string): string | undefined =>
  PAGE_URL.exec(text)?.groups?.url;

const SNAPSHOT_FILE = /\]\((?<path>[^)\s]+\.yml)\)/gu;

/** Snapshot files a response links (`[Snapshot](/…/page-….yml)`). */
export const snapshotFilesOf = (text: string): string[] =>
  [...text.matchAll(SNAPSHOT_FILE)].flatMap((match) =>
    match.groups?.path ? [match.groups.path] : []
  );

const TAB_LINE =
  /^- (?<index>\d+): (?<current>\(current\) )?\[(?<title>[^\]]*)\]\((?<url>[^)]*)\)/gmu;

export interface ListedTab {
  current: boolean;
  index: number;
  title: string;
  url: string;
}

/** The tabs in a `browser_tabs` list result. */
export const tabsOf = (text: string): ListedTab[] =>
  [...text.matchAll(TAB_LINE)].map((match) => ({
    index: Number(match.groups?.index),
    current: Boolean(match.groups?.current),
    title: match.groups?.title ?? "",
    url: match.groups?.url ?? "",
  }));

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * The tool calls in an MCP request body (one JSON-RPC message, or a batch);
 * `undefined` when the body isn't JSON.
 */
export const toolCallsOf = (body: string): BrowserToolCall[] | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  const messages = Array.isArray(parsed) ? parsed : [parsed];
  return messages.flatMap((message) => {
    const record = recordOf(message);
    if (record.method !== "tools/call") {
      return [];
    }
    const params = recordOf(record.params);
    return typeof params.name === "string"
      ? [{ id: record.id, name: params.name, args: recordOf(params.arguments) }]
      : [];
  });
};

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

/** What the person's Ask me first list is answered with when none applies. */
export const ASK_FIRST_NONE = "none";

export type BrowserEffect = "look" | "change";

/** What an acting call says it does (the fields the proxy adds). */
export interface Declaration {
  askFirst?: string;
  effect?: BrowserEffect;
  summary?: string;
}

/** The fields every acting tool's schema gets, as the agent sees them. */
export const DECLARED_FIELDS = {
  effect: {
    type: "string",
    enum: ["look", "change"],
    description:
      'What this does on the site. "look": opens, reads, scrolls, fills in a field or searches, and sends nothing that changes anything. "change": pays, orders, books, posts, sends, saves, deletes or changes a setting, whatever the button is called.',
  },
  summary: {
    type: "string",
    description:
      'With effect "change": one plain sentence of what it will do ("place the order for 2 lattes"), shown to the person.',
  },
  ask_first: {
    type: "string",
    description:
      'With effect "change": the person\'s Ask me first line this falls under, or "none" when it falls under none. Left out, it asks.',
  },
} as const;

const DECLARED_KEYS = Object.keys(DECLARED_FIELDS);

/** The declaration in a call's arguments. */
export const declarationOf = (call: BrowserToolCall): Declaration => {
  const effect = str(call.args.effect);
  return {
    ...(effect === "look" || effect === "change" ? { effect } : {}),
    ...(str(call.args.summary).trim()
      ? { summary: str(call.args.summary).trim() }
      : {}),
    ...(str(call.args.ask_first).trim()
      ? { askFirst: str(call.args.ask_first).trim() }
      : {}),
  };
};

/** Whether a change needs a person's yes (Handoff's askFirstCheck rule). */
export const changeAsks = (declaration: Declaration): boolean =>
  declaration.askFirst?.toLowerCase() !== ASK_FIRST_NONE;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Whether a "look" call commits something the page could send: a click, a
 * key, a submit, a dialog answer, a drop or upload, a script. Typing or
 * filling a field without submitting commits nothing (what a page sends
 * then is autocomplete or logging), so it isn't watched.
 */
export const commits = (call: BrowserToolCall): boolean => {
  if (call.name === "browser_type") {
    return call.args.submit === true;
  }
  return call.name !== "browser_fill_form";
};

/** What the proxy knows while checking one call. */
export interface GateContext {
  access: BrowserAccess;
  /** The site the agent's tab is on (for the person's words). */
  site?: string;
}

/**
 * The proxy's answer to one call: refuse it (plain words the agent reads
 * as the tool's error), or let it through, watching the page's requests
 * while it runs when it said it only looks.
 */
export type GateVerdict = { refusal: string } | { watch: boolean };

const askFirstWords = (declaration: Declaration, site: string): string => {
  const what = declaration.summary ?? "this step";
  const line = declaration.askFirst
    ? `It falls under "${declaration.askFirst}" on the person's Ask me first list.`
    : "It may be on the person's Ask me first list.";
  return `Ask me first: "${what}" on ${site}. ${line} Nothing was done. Call request_approval saying "I'm about to ${what} on ${site}", then end your turn; when the person says yes, do it again. If request_approval says no approval is needed, do it again with ask_first "none".`;
};

/** The proxy's verdict on one tool call. */
export const gateToolCall = (
  call: BrowserToolCall,
  context: GateContext
): GateVerdict => {
  if (BROWSER_DENIED_TOOLS.includes(call.name)) {
    return { refusal: `${call.name} is not available in Handoff's browser.` };
  }
  if (context.access === "look") {
    return BROWSER_READ_TOOLS.includes(call.name)
      ? { watch: false }
      : {
          refusal: `This turn may only look at pages (plan mode or a read-only role): ${call.name} is not allowed. Use navigate, snapshot, screenshot or tabs.`,
        };
  }
  if (!BROWSER_ACTING_TOOLS.includes(call.name)) {
    return { watch: false };
  }
  const declaration = declarationOf(call);
  if (!declaration.effect) {
    return {
      refusal: `Say what ${call.name} does on the site: add effect "look" (reads, fills in, searches) or "change" (pays, posts, sends, saves, deletes), with a summary and ask_first for a change.`,
    };
  }
  if (declaration.effect === "look") {
    // browser_network_request sends from outside the page: no watch sees it.
    const method = str(call.args.method).toUpperCase() || "GET";
    if (call.name === "browser_network_request" && !SAFE_METHODS.has(method)) {
      return {
        refusal: `A ${method} request changes something: say effect "change", with a summary and ask_first.`,
      };
    }
    return { watch: context.access === "act" && commits(call) };
  }
  if (!declaration.summary) {
    return {
      refusal: `With effect "change", say what it will do in summary (one plain sentence), and ask_first.`,
    };
  }
  if (context.access === "approved" || !changeAsks(declaration)) {
    return { watch: false };
  }
  return { refusal: askFirstWords(declaration, context.site ?? "this site") };
};

/** A request a page sent while a "look" call ran. */
export interface PageRequest {
  method: string;
  /** The page that sent it (its Referer), when known. */
  pageUrl?: string;
  postData?: string;
  /** CDP's resource type: Document, XHR, Fetch, Ping, ... */
  resourceType: string;
  url: string;
}

const hostOf = (url: string | undefined): string | undefined => {
  if (!url) {
    return undefined;
  }
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
};

const IP_HOST = /^[\d.]+$|:/u;
const SHORT_LABEL_MAX = 3;

/**
 * The registrable part of a host, near enough (`shop.example.co.uk` →
 * `example.co.uk`, `www.instagram.com` → `instagram.com`): two labels, or
 * three when the second-last is a short one like "co" or "com".
 */
export const siteKeyOf = (host: string): string => {
  if (IP_HOST.test(host)) {
    return host;
  }
  const labels = host.split(".");
  const second = labels.at(-2) ?? "";
  const take = labels.length > 2 && second.length <= SHORT_LABEL_MAX ? 3 : 2;
  return labels.slice(-take).join(".");
};

/** Telemetry the page can't read an answer to (sendBeacon, ping, reports). */
const FIRE_AND_FORGET = new Set(["Ping", "CSPViolationReport"]);

const OPERATION_NAME =
  /^[A-Z][A-Za-z0-9]*(?<kind>Query|Mutation|Subscription)$/u;
const GRAPHQL_READ = /^\s*(?:query\b|\{)/u;

const bodyValues = (postData: string): unknown[] => {
  try {
    const parsed: unknown = JSON.parse(postData);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    return items.flatMap((item) => Object.values(recordOf(item)));
  } catch {
    return [...new URLSearchParams(postData).values()];
  }
};

const bodyQueries = (postData: string): unknown[] => {
  try {
    const parsed: unknown = JSON.parse(postData);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    return items.map((item) => recordOf(item).query);
  } catch {
    return [new URLSearchParams(postData).get("query")];
  }
};

/**
 * A GraphQL read sent as POST (as Instagram and many apps do for every
 * page): a `query` operation, or a persisted one whose operation name ends
 * in "Query" (Relay's rule), and nothing in it ends in "Mutation".
 */
export const isGraphqlRead = (postData: string | undefined): boolean => {
  if (!postData) {
    return false;
  }
  const kinds = bodyValues(postData).flatMap((value) => {
    const kind = OPERATION_NAME.exec(str(value))?.groups?.kind;
    return kind ? [kind] : [];
  });
  const queries = bodyQueries(postData).filter(
    (query): query is string => typeof query === "string"
  );
  if (kinds.some((kind) => kind !== "Query")) {
    return false;
  }
  if (queries.length > 0) {
    return queries.every((query) => GRAPHQL_READ.test(query));
  }
  return kinds.length > 0;
};

/**
 * Whether a request a page sends while a "look" call runs may go: anything
 * that only reads (GET, HEAD, OPTIONS, a GraphQL read), and a beacon to
 * another site (analytics the page can't even read an answer to). Every
 * other request is held: a form posted, an order sent by script, a payment
 * call to another site.
 */
export const requestVerdict = (request: PageRequest): "pass" | "hold" => {
  if (SAFE_METHODS.has(request.method.toUpperCase())) {
    return "pass";
  }
  const host = hostOf(request.url);
  const page = hostOf(request.pageUrl);
  const crossSite =
    host !== undefined &&
    page !== undefined &&
    siteKeyOf(host) !== siteKeyOf(page);
  if (crossSite && FIRE_AND_FORGET.has(request.resourceType)) {
    return "pass";
  }
  return isGraphqlRead(request.postData) ? "pass" : "hold";
};

/**
 * What the agent reads (a note under the call's normal answer) when the
 * page tried to send something while a "look" call ran: those requests were
 * failed before they left, which is the safety; the note says what to do.
 */
export const heldWords = (
  call: string,
  held: readonly PageRequest[]
): string => {
  const shown = held
    .slice(0, 3)
    .map((request) => {
      let where = request.url;
      try {
        const url = new URL(request.url);
        where = `${siteKeyOf(url.hostname)}${url.pathname}`;
      } catch {
        // keep the raw URL
      }
      return `${request.method} ${where}`;
    })
    .join(", ");
  return `### Held back\nYou said ${call} only looks, so what the page was about to send was stopped before it left (${shown}${held.length > 3 ? ", ..." : ""}); nothing was sent. If this was meant to pay, order, post, send or change something, do it again with effect "change", a summary and ask_first. If it only opened or showed something and the page now looks broken, do it again with effect "change" and ask_first "none".`;
};

const notedMessage = (json: string, note: string): string => {
  try {
    const message = recordOf(JSON.parse(json));
    const result = recordOf(message.result);
    if (!Array.isArray(result.content)) {
      return json;
    }
    return JSON.stringify({
      ...message,
      result: {
        ...result,
        content: [...result.content, { type: "text", text: note }],
      },
    });
  } catch {
    return json;
  }
};

/** A tool response (JSON, or SSE `data:` lines) with a note added. */
export const withNote = (body: string, note: string): string =>
  body.includes("data: ")
    ? body
        .split("\n")
        .map((line) =>
          line.startsWith("data: ")
            ? `data: ${notedMessage(line.slice("data: ".length), note)}`
            : line
        )
        .join("\n")
    : notedMessage(body, note);

/** A saved file a result links: `[Snapshot](/abs/page-….yml)`. */
const LINKED_FILE = /\[(?<label>[^\]\n]+)\]\((?<path>[^)\s]+\.(?:yml|md))\)/gu;
/** The most of one linked file put into an answer. */
const INLINE_FILE_MAX = 40_000;

const inlinedText = (
  text: string,
  read: (path: string) => string | undefined
): string =>
  text.replace(LINKED_FILE, (link, label: string, path: string) => {
    const content = read(path);
    if (content === undefined) {
      return link;
    }
    const clipped =
      content.length > INLINE_FILE_MAX
        ? `${content.slice(0, INLINE_FILE_MAX)}\n… (cut)`
        : content;
    const fence = path.endsWith(".yml") ? "yaml" : "md";
    return `${label}:\n\`\`\`${fence}\n${clipped.trimEnd()}\n\`\`\``;
  });

const inlinedMessage = (
  json: string,
  read: (path: string) => string | undefined
): string => {
  try {
    const message = recordOf(JSON.parse(json));
    const result = recordOf(message.result);
    if (!Array.isArray(result.content)) {
      return json;
    }
    return JSON.stringify({
      ...message,
      result: {
        ...result,
        content: result.content.map((item) => {
          const entry = recordOf(item);
          return typeof entry.text === "string"
            ? { ...entry, text: inlinedText(entry.text, read) }
            : item;
        }),
      },
    });
  } catch {
    return json;
  }
};

/**
 * A tool response (JSON, or SSE `data:` lines) with the files it links
 * (page snapshots) put in, for a client that can't read them from disk.
 * `read` answers undefined for a file it won't give out.
 */
export const withInlinedFiles = (
  body: string,
  read: (path: string) => string | undefined
): string =>
  body.includes("data: ")
    ? body
        .split("\n")
        .map((line) =>
          line.startsWith("data: ")
            ? `data: ${inlinedMessage(line.slice("data: ".length), read)}`
            : line
        )
        .join("\n")
    : inlinedMessage(body, read);

/** `body` (a JSON-RPC tools/call) without the declared fields. */
export const withoutDeclaredFields = (body: string): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  const strip = (message: unknown) => {
    const params = recordOf(recordOf(message).params);
    const args = recordOf(params.arguments);
    for (const key of DECLARED_KEYS) {
      delete args[key];
    }
  };
  for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
    strip(message);
  }
  return JSON.stringify(parsed);
};

const declaredTool = (tool: unknown): unknown => {
  const record = recordOf(tool);
  if (!BROWSER_ACTING_TOOLS.includes(str(record.name))) {
    return tool;
  }
  const schema = recordOf(record.inputSchema);
  const required = Array.isArray(schema.required) ? schema.required : [];
  return {
    ...record,
    inputSchema: {
      ...schema,
      type: "object",
      properties: { ...recordOf(schema.properties), ...DECLARED_FIELDS },
      required: [...required, "effect"],
    },
  };
};

const declaredMessage = (json: string): string => {
  try {
    const message = recordOf(JSON.parse(json));
    const result = recordOf(message.result);
    if (!Array.isArray(result.tools)) {
      return json;
    }
    const tools = result.tools
      .filter((tool) => recordOf(tool).name !== BROWSER_SIGNIN_TOOL)
      .map(declaredTool);
    return JSON.stringify({
      ...message,
      result: { ...result, tools: [...tools, SIGNIN_TOOL] },
    });
  } catch {
    return json;
  }
};

/**
 * A tools/list response (JSON, or SSE `data:` lines) whose acting tools ask
 * for `effect`, `summary` and `ask_first`, with Handoff's sign-in request.
 */
export const withDeclaredFields = (body: string): string =>
  body.includes("data: ")
    ? body
        .split("\n")
        .map((line) =>
          line.startsWith("data: ")
            ? `data: ${declaredMessage(line.slice("data: ".length))}`
            : line
        )
        .join("\n")
    : declaredMessage(body);

/** Whether a JSON-RPC body asks for the tool list. */
export const asksToolList = (body: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(body);
    return (Array.isArray(parsed) ? parsed : [parsed]).some(
      (message) => recordOf(message).method === "tools/list"
    );
  } catch {
    return false;
  }
};

/** A JSON-RPC tool result that is an error the agent reads. */
export const toolError = (id: unknown, message: string): string =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: id ?? null,
    result: {
      content: [{ type: "text", text: `### Error\n${message}` }],
      isError: true,
    },
  });

/** The text of a tool response (JSON, or SSE `data:` lines). */
export const responseText = (body: string): string => {
  const data = body
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice("data: ".length));
  const parts = data.length > 0 ? data : [body];
  return parts
    .flatMap((part) => {
      try {
        const { content } = recordOf(recordOf(JSON.parse(part)).result);
        return Array.isArray(content)
          ? content.map((item) => str(recordOf(item).text))
          : [];
      } catch {
        return [];
      }
    })
    .join("\n");
};

const replacedMessage = (
  json: string,
  text: string,
  isError: boolean
): string => {
  try {
    const message = recordOf(JSON.parse(json));
    if (!("result" in message)) {
      return json;
    }
    return JSON.stringify({
      ...message,
      result: {
        content: [{ type: "text", text }],
        ...(isError ? { isError: true } : {}),
      },
    });
  } catch {
    return json;
  }
};

/**
 * A tool response (JSON, or SSE `data:` lines) whose result is `text`
 * instead (a Playwright timeout said in plain words).
 */
export const withResult = (
  body: string,
  text: string,
  isError: boolean
): string =>
  body.includes("data: ")
    ? body
        .split("\n")
        .map((line) =>
          line.startsWith("data: ")
            ? `data: ${replacedMessage(line.slice("data: ".length), text, isError)}`
            : line
        )
        .join("\n")
    : replacedMessage(body, text, isError);
