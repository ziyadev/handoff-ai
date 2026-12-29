/**
 * What the runtime checks before an agent touches an app on the person's
 * computer (docs/desktop.md), the pure part (tests import it). Enforced in
 * code on every `tools/call`, whatever the agent's CLI was told:
 *
 * - A `look` turn (plan mode, a read-only role) may only call
 *   `DESKTOP_READ_TOOLS`.
 * - Every acting call names its `app` and declares its `effect` ("look" or
 *   "change"); a change also says what it does (`summary`) and which Ask me
 *   first line it falls under (`ask_first`, "none" when none). A change
 *   under a line (or left out) is refused until a person says yes; the turn
 *   that yes starts (`approved`) does it. Same fields and rules as the
 *   browser (browser-guard.ts).
 * - Stop (the overlay's button, its shortcut, Settings) refuses every
 *   acting call until the person lets agents use apps again.
 * - Nothing acts while the person types or moves the mouse
 *   (`personIsActive`): the call waits until they've been still a moment,
 *   then goes on; if they keep going, it is refused with a plain note.
 */
import type { BrowserToolCall, Declaration } from "./browser-guard.ts";
import { changeAsks, declarationOf } from "./browser-guard.ts";
import type { DesktopAccess } from "./desktop-spec.ts";
import { DESKTOP_ACTING_TOOLS, DESKTOP_READ_TOOLS } from "./desktop-spec.ts";

/** The fields every acting tool's schema gets (same keys as the browser's). */
const DECLARED_FIELDS = {
  effect: {
    type: "string",
    enum: ["look", "change"],
    description:
      'What this does in the app. "look": opens, reads, scrolls, moves around, fills in a field or searches, and saves or sends nothing. "change": saves, sends, pays, posts, deletes, books or changes a setting, whatever the button is called.',
  },
  summary: {
    type: "string",
    description:
      'With effect "change": one plain sentence of what it will do ("send the invoice to Sam"), shown to the person.',
  },
  ask_first: {
    type: "string",
    description:
      'With effect "change": the person\'s Ask me first line this falls under, or "none" when it falls under none. Left out, it asks.',
  },
} as const;

const APP_FIELD = {
  type: "string",
  description:
    'The app, by the name desktop_apps shows ("Mousepad", "Excel", "WhatsApp").',
} as const;

const REF_FIELD = {
  type: "string",
  description:
    "The element's ref from your last desktop_snapshot of this app (ref=d12).",
} as const;

interface ToolSpec {
  description: string;
  inputSchema: {
    properties: Record<string, unknown>;
    required: string[];
    type: "object";
  };
  name: string;
}

const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[]
): ToolSpec => {
  const acting = DESKTOP_ACTING_TOOLS.includes(name);
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties: acting ? { ...properties, ...DECLARED_FIELDS } : properties,
      required: acting ? [...required, "effect"] : required,
    },
  };
};

/** The tools the `desktop` server lists, as agents see them. */
export const DESKTOP_TOOLS: readonly ToolSpec[] = [
  tool(
    "desktop_apps",
    "List the apps open on the person's computer, with their windows.",
    {},
    []
  ),
  tool(
    "desktop_snapshot",
    "Read an app's window through the computer's accessibility tree: every button, field, menu and text, with a ref to act on and the text fields' contents. Prefer this to a screenshot.",
    { app: APP_FIELD },
    ["app"]
  ),
  tool(
    "desktop_screenshot",
    "A picture of an app's window (or the whole screen without app), saved as a PNG; link it to show the person. Use when the snapshot doesn't show what you need (charts, images, canvas apps).",
    { app: APP_FIELD },
    []
  ),
  tool(
    "desktop_open_app",
    "Open an app on the person's computer by its name or command.",
    { name: { type: "string", description: "The app to open." } },
    ["name"]
  ),
  tool(
    "desktop_click",
    "Press a button, menu item, tab, checkbox or link in an app, by its ref.",
    { app: APP_FIELD, ref: REF_FIELD },
    ["app", "ref"]
  ),
  tool(
    "desktop_type",
    "Type text into an app. With ref, it replaces that field's text; without, it types where the cursor is. submit presses Enter after.",
    {
      app: APP_FIELD,
      ref: REF_FIELD,
      text: { type: "string", description: "The text." },
      submit: { type: "boolean", description: "Press Enter after." },
    },
    ["app", "text"]
  ),
  tool(
    "desktop_press_key",
    'Press a key or a shortcut in an app: "enter", "tab", "escape", "ctrl+s", "cmd+s".',
    {
      app: APP_FIELD,
      keys: { type: "string", description: "The key or shortcut." },
    },
    ["app", "keys"]
  ),
];

/** What the runtime knows while checking one call. */
export interface DesktopGateContext {
  access: DesktopAccess;
  /** The person pressed Stop and hasn't let agents use apps again. */
  stopped: boolean;
}

/** Refuse a call (the agent reads it as the tool's error), or let it go. */
export type DesktopVerdict =
  | { refusal: string }
  | { acting: boolean; declaration: Declaration };

const str = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

/** The app a call names (`app`, or `name` for desktop_open_app). */
export const appOfCall = (call: BrowserToolCall): string =>
  str(call.args.app) || str(call.args.name);

export const STOPPED_WORDS =
  "The person pressed Stop: agents may not use apps on this computer until they turn it back on. Nothing was done. Tell them in one line what you were about to do, then end your turn.";

const askFirstWords = (declaration: Declaration, app: string): string => {
  const what = declaration.summary ?? "this step";
  const line = declaration.askFirst
    ? `It falls under "${declaration.askFirst}" on the person's Ask me first list.`
    : "It may be on the person's Ask me first list.";
  return `Ask me first: "${what}" in ${app}. ${line} Nothing was done. Call request_approval saying "I'm about to ${what} in ${app}", then end your turn; when the person says yes, do it again. If request_approval says no approval is needed, do it again with ask_first "none".`;
};

/** The runtime's verdict on one desktop tool call. */
export const gateDesktopCall = (
  call: BrowserToolCall,
  context: DesktopGateContext
): DesktopVerdict => {
  const known =
    DESKTOP_READ_TOOLS.includes(call.name) ||
    DESKTOP_ACTING_TOOLS.includes(call.name);
  if (!known) {
    return { refusal: `There is no ${call.name} tool.` };
  }
  if (DESKTOP_READ_TOOLS.includes(call.name)) {
    return { acting: false, declaration: {} };
  }
  if (context.access === "look") {
    return {
      refusal: `This turn may only look at apps (plan mode or a read-only role): ${call.name} is not allowed. Use desktop_apps, desktop_snapshot or desktop_screenshot.`,
    };
  }
  if (context.stopped) {
    return { refusal: STOPPED_WORDS };
  }
  const app = appOfCall(call);
  if (!app) {
    return { refusal: `Say which app ${call.name} is for (app).` };
  }
  const declaration = declarationOf(call);
  if (!declaration.effect) {
    return {
      refusal: `Say what ${call.name} does in ${app}: add effect "look" (opens, reads, scrolls, fills in a field, searches) or "change" (saves, sends, pays, posts, deletes, changes a setting), with a summary and ask_first for a change.`,
    };
  }
  if (declaration.effect === "look") {
    return { acting: true, declaration };
  }
  if (!declaration.summary) {
    return {
      refusal: `With effect "change", say what it will do in summary (one plain sentence), and ask_first.`,
    };
  }
  if (context.access === "approved" || !changeAsks(declaration)) {
    return { acting: true, declaration };
  }
  return { refusal: askFirstWords(declaration, app) };
};

/** The person has been still this long before an agent acts. */
export const QUIET_MS = 1500;
/** Input this close after the agent's own counts as the agent's. */
const OWN_INPUT_SLACK_MS = 400;

/**
 * Whether the person is using the computer right now: the system's last
 * key press or mouse move was less than `QUIET_MS` ago and isn't the
 * agent's own (its keys and clicks reset the same idle clock). Unknown idle
 * time (no way to tell on this desktop) counts as still.
 */
export const personIsActive = (input: {
  /** Since the last input anywhere on the computer; undefined: unknown. */
  idleMs: number | undefined;
  /** Since the agent's own last key or click; undefined: none yet. */
  ownInputAgoMs: number | undefined;
}): boolean => {
  if (input.idleMs === undefined || input.idleMs >= QUIET_MS) {
    return false;
  }
  if (input.ownInputAgoMs === undefined) {
    return true;
  }
  return input.idleMs + OWN_INPUT_SLACK_MS < input.ownInputAgoMs;
};

/** How long an acting call waits for the person to finish before giving up. */
export const PAUSE_MAX_MS = 60_000;

export const busyWords = (app: string): string =>
  `The person is using the computer, so nothing was done in ${app} (agents never type or click while they do). Wait a little, then try again; if they keep working, tell them what you need to do and end your turn.`;

/** One element of an app's accessibility tree, as the helpers report it. */
export interface DesktopNode {
  depth: number;
  name: string;
  /** Child indexes from the app (or its window) down to this element. */
  path: number[];
  role: string;
  states?: string[];
  value?: string;
}

/** What a ref stands for: re-checked when the agent acts on it. */
export interface DesktopTarget {
  name: string;
  path: number[];
  role: string;
}

const STRUCTURE_ROLES = new Set([
  "filler",
  "panel",
  "pane",
  "group",
  "scroll pane",
  "section",
  "custom",
  "unknown",
  "layered pane",
  "viewport",
]);

const MAX_VALUE = 600;

const quoted = (text: string): string => JSON.stringify(text);

/**
 * The snapshot an agent reads (`- button "Save" [ref=d12]`, Playwright's
 * shape) and what each ref stands for. Unnamed layout boxes are left out;
 * their children keep their place.
 */
export const formatTree = (
  app: string,
  nodes: readonly DesktopNode[]
): { refs: Map<string, DesktopTarget>; text: string } => {
  const refs = new Map<string, DesktopTarget>();
  const lines = [`- app ${quoted(app)}`];
  const shownDepths: number[] = [];
  for (const node of nodes) {
    const structural =
      STRUCTURE_ROLES.has(node.role.toLowerCase()) && !node.name && !node.value;
    if (structural) {
      continue;
    }
    while (shownDepths.length > 0 && (shownDepths.at(-1) ?? 0) >= node.depth) {
      shownDepths.pop();
    }
    const indent = "  ".repeat(shownDepths.length + 1);
    shownDepths.push(node.depth);
    const ref = `d${refs.size + 1}`;
    refs.set(ref, { path: node.path, role: node.role, name: node.name });
    const states = node.states?.length ? ` [${node.states.join(", ")}]` : "";
    const value =
      node.value === undefined
        ? ""
        : `: ${quoted(node.value.length > MAX_VALUE ? `${node.value.slice(0, MAX_VALUE)}…` : node.value)}`;
    lines.push(
      `${indent}- ${node.role || "element"} ${quoted(node.name)}${states} [ref=${ref}]${value}`
    );
  }
  return { refs, text: lines.join("\n") };
};
