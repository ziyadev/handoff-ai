/**
 * What the runtime's browser proxy checks on every agent tool call
 * (docs/browser.md), the pure part (tests import it):
 *
 * - a `look` turn (plan mode, a read-only role) may only call
 *   `BROWSER_READ_TOOLS`, whatever its CLI's own tool lists say;
 * - an `act` turn is stopped before a click (or a typed comment sent with
 *   Enter) that pays, posts, sends or deletes, and asked to call
 *   request_approval; the turn a person's yes starts (`approved`) does it.
 *
 * Element names come from the agent's own description and from the page
 * snapshots the proxy has seen (`[ref=e12]` → `button "Post"`), so an
 * agent describing a "Pay now" button as "e12" is still stopped.
 */
import type { BrowserAccess } from "./browser-spec.ts";
import { BROWSER_DENIED_TOOLS, BROWSER_READ_TOOLS } from "./browser-spec.ts";

export interface BrowserToolCall {
  args: Record<string, unknown>;
  id: unknown;
  name: string;
}

/**
 * Why an action needs a person's yes, by kind (Ask me first's defaults),
 * the most specific first ("Delete post" is deleting).
 */
const RISKY: readonly { kind: string; pattern: RegExp }[] = [
  {
    kind: "paying",
    pattern:
      /\b(?:pay|payment|buy|purchase|check ?out|place (?:your |the )?order|order now|complete (?:order|purchase)|subscribe|donate|book now|upgrade)\b/iu,
  },
  {
    kind: "deleting",
    pattern:
      /\b(?:delete|remove|erase|discard|unsubscribe|deactivate|close (?:my |your )?account)\b/iu,
  },
  {
    kind: "posting or sending",
    pattern:
      /\b(?:post|publish|share|send|reply|comment|tweet|submit|upload)\b/iu,
  },
];

/** A text field whose Enter sends what was typed to other people. */
const MESSAGE_FIELD =
  /\b(?:comment|message|reply|post|caption|tweet|chat|write)\b/iu;

/** The kind of risky action a button or link name names, if any. */
export const riskyAction = (label: string): string | undefined =>
  RISKY.find((item) => item.pattern.test(label))?.kind;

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

/** What the proxy knows while checking one call. */
export interface GateContext {
  access: BrowserAccess;
  /** The name of the field this session last typed into (for Enter). */
  lastTyped?: string;
  /** Accessible names by ref, from the snapshots seen so far. */
  names: ReadonlyMap<string, string>;
}

const ASK_FIRST_NOTE =
  "is on your Ask me first list. Call request_approval saying exactly what you're about to do, then end your turn. When the person says yes, do this step again.";

/** The labels a click's target goes by: the agent's words and the page's. */
const labelsOf = (call: BrowserToolCall, context: GateContext): string[] => {
  const target = str(call.args.target) || str(call.args.ref);
  return [str(call.args.element), context.names.get(target) ?? ""].filter(
    (label) => label.length > 0
  );
};

const riskyLabel = (
  labels: readonly string[]
): { kind: string; label: string } | undefined => {
  for (const label of labels) {
    const kind = riskyAction(label);
    if (kind) {
      return { kind, label };
    }
  }
  return undefined;
};

/** Why a risky (not yet approved) action is stopped, if it is one. */
const askFirstRefusal = (
  call: BrowserToolCall,
  context: GateContext
): string | undefined => {
  if (call.name === "browser_click") {
    const risky = riskyLabel(labelsOf(call, context));
    return risky
      ? `Stopped before clicking "${risky.label}": ${risky.kind} ${ASK_FIRST_NOTE}`
      : undefined;
  }
  const labels = labelsOf(call, context);
  if (call.name === "browser_type" && call.args.submit === true) {
    const risky =
      riskyLabel(labels) ??
      (labels.some((label) => MESSAGE_FIELD.test(label))
        ? { kind: "posting or sending", label: labels.join(" / ") }
        : undefined);
    return risky
      ? `Stopped before sending what you typed in "${risky.label}": ${risky.kind} ${ASK_FIRST_NOTE}`
      : undefined;
  }
  if (
    call.name === "browser_press_key" &&
    str(call.args.key) === "Enter" &&
    context.lastTyped &&
    MESSAGE_FIELD.test(context.lastTyped)
  ) {
    return `Stopped before pressing Enter in "${context.lastTyped}": posting or sending ${ASK_FIRST_NOTE}`;
  }
  return undefined;
};

/**
 * Why the proxy refuses this call, or undefined to let it through. Plain
 * words the agent reads as the tool's error.
 */
export const gateToolCall = (
  call: BrowserToolCall,
  context: GateContext
): string | undefined => {
  if (BROWSER_DENIED_TOOLS.includes(call.name)) {
    return `${call.name} is not available in Handoff's browser.`;
  }
  if (context.access === "look") {
    return BROWSER_READ_TOOLS.includes(call.name)
      ? undefined
      : `This turn may only look at pages (plan mode or a read-only role): ${call.name} is not allowed. Use navigate, snapshot, screenshot or tabs.`;
  }
  return context.access === "approved"
    ? undefined
    : askFirstRefusal(call, context);
};

/** The field a call typed into, for a later Enter (else undefined). */
export const typedInto = (
  call: BrowserToolCall,
  names: ReadonlyMap<string, string>
): string | undefined => {
  if (call.name !== "browser_type" && call.name !== "browser_fill_form") {
    return undefined;
  }
  if (call.name === "browser_fill_form") {
    const fields = Array.isArray(call.args.fields) ? call.args.fields : [];
    const last = recordOf(fields.at(-1));
    return str(last.name) || names.get(str(last.target)) || undefined;
  }
  const target = str(call.args.target);
  return names.get(target) ?? (str(call.args.element) || undefined);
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
