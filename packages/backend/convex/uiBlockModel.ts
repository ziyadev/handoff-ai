import type { Infer } from "convex/values";
import { v } from "convex/values";
import { z } from "zod";
import { isAbsolutePath, isWebUrl } from "./linkModel";

// UI blocks an agent attaches to its message (show_ui): a few buttons, quick
// replies, a key-value summary, a small table, a checklist, images or a link
// card. Declarative data only, checked here on the server and drawn by the
// web app with design-system components (components/ui-blocks): never HTML,
// never code. Nothing in a block runs by itself: every action waits for a
// person's click, and the ones that touch the computer beyond opening a
// file (shutting it down, restarting, sleeping) or that the agent's "Ask me
// first" list names ask the person to confirm, saying exactly what happens.
// Kept free of server imports: the web app uses the same types.

export const BLOCKS_MAX = 4;
export const BUTTONS_MAX = 4;
export const CHOICES_MAX = 6;
export const SUMMARY_ITEMS_MAX = 12;
export const TABLE_COLUMNS_MAX = 6;
export const TABLE_ROWS_MAX = 10;
export const CHECKLIST_MAX = 12;
export const IMAGE_STRIP_MAX = 6;
const LABEL_MAX = 40;
const TEXT_MAX = 200;
const TITLE_MAX = 80;
const CELL_MAX = 120;
const APP_MAX = 200;
const REPLY_MAX = 500;

export const POWER_ACTIONS = ["shutdown", "restart", "sleep"] as const;
export type PowerAction = (typeof POWER_ACTIONS)[number];

// ---- Stored shape (Convex) ---------------------------------------------------------------

export const blockActionValidator = v.union(
  v.object({ kind: v.literal("open_artifact"), artifactId: v.id("artifacts") }),
  v.object({ kind: v.literal("open_file"), path: v.string() }),
  v.object({ kind: v.literal("open_folder"), path: v.string() }),
  v.object({ kind: v.literal("open_url"), url: v.string() }),
  v.object({ kind: v.literal("open_app"), app: v.string() }),
  v.object({
    kind: v.literal("run_routine"),
    routineId: v.id("routines"),
    name: v.string(),
  }),
  v.object({ kind: v.literal("reply"), text: v.string() }),
  v.object({
    kind: v.literal("power"),
    action: v.union(
      v.literal("shutdown"),
      v.literal("restart"),
      v.literal("sleep")
    ),
  })
);
export type BlockAction = Infer<typeof blockActionValidator>;

const buttonValidator = v.object({
  label: v.string(),
  action: blockActionValidator,
  style: v.optional(v.union(v.literal("primary"), v.literal("secondary"))),
  /**
   * Set by the server, never the agent: the confirm dialog's words (what
   * exactly happens). Absent = runs on the click.
   */
  confirm: v.optional(v.string()),
});
export type BlockButton = Infer<typeof buttonValidator>;

export const uiBlockValidator = v.union(
  v.object({ type: v.literal("buttons"), buttons: v.array(buttonValidator) }),
  v.object({
    type: v.literal("choices"),
    prompt: v.optional(v.string()),
    options: v.array(v.string()),
  }),
  v.object({
    type: v.literal("summary"),
    title: v.optional(v.string()),
    items: v.array(v.object({ label: v.string(), value: v.string() })),
  }),
  v.object({
    type: v.literal("table"),
    title: v.optional(v.string()),
    columns: v.array(v.string()),
    rows: v.array(v.array(v.string())),
  }),
  v.object({
    type: v.literal("checklist"),
    title: v.optional(v.string()),
    items: v.array(v.object({ label: v.string(), done: v.boolean() })),
  }),
  v.object({
    type: v.literal("images"),
    images: v.array(
      v.object({
        path: v.optional(v.string()),
        url: v.optional(v.string()),
        caption: v.optional(v.string()),
      })
    ),
  }),
  v.object({
    type: v.literal("link"),
    url: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
  })
);
export type UiBlock = Infer<typeof uiBlockValidator>;
export const uiBlocksField = v.optional(v.array(uiBlockValidator));

// ---- What an agent may send (zod: the tool's input and the server check) ---------------

const text = (max: number) => z.string().trim().min(1).max(max);
const absolutePath = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine(isAbsolutePath, "must be a full path (/Users/... or C:/...)");
const webUrl = z.string().trim().refine(isWebUrl, "must be an http(s) link");
const SAFE_APP = /^[^\0\n\r]+$/u;

export const blockActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("open_artifact"),
    artifactId: z
      .string()
      .min(1)
      .describe("An artifact id from create_artifact."),
  }),
  z.object({ kind: z.literal("open_file"), path: absolutePath }),
  z.object({ kind: z.literal("open_folder"), path: absolutePath }),
  z.object({ kind: z.literal("open_url"), url: webUrl }),
  z.object({
    kind: z.literal("open_app"),
    app: text(APP_MAX)
      .regex(SAFE_APP)
      .describe('An app\'s name ("Calculator") or its full path.'),
  }),
  z.object({
    kind: z.literal("run_routine"),
    routineId: z.string().min(1).describe("A routine's id."),
  }),
  z.object({ kind: z.literal("reply"), text: text(REPLY_MAX) }),
  z.object({ kind: z.literal("power"), action: z.enum(POWER_ACTIONS) }),
]);
export type BlockActionInput = z.output<typeof blockActionSchema>;

const imageInput = z
  .object({
    path: absolutePath.optional(),
    url: webUrl.optional(),
    caption: text(TEXT_MAX).optional(),
  })
  .refine((image) => image.path || image.url, "give a path or a url");

export const uiBlockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("buttons"),
    buttons: z
      .array(
        z.object({
          label: text(LABEL_MAX),
          action: blockActionSchema,
          style: z.enum(["primary", "secondary"]).optional(),
        })
      )
      .min(1)
      .max(BUTTONS_MAX),
  }),
  z.object({
    type: z.literal("choices"),
    prompt: text(TEXT_MAX).optional(),
    options: z.array(text(LABEL_MAX)).min(2).max(CHOICES_MAX),
  }),
  z.object({
    type: z.literal("summary"),
    title: text(TITLE_MAX).optional(),
    items: z
      .array(z.object({ label: text(LABEL_MAX), value: text(TEXT_MAX) }))
      .min(1)
      .max(SUMMARY_ITEMS_MAX),
  }),
  z
    .object({
      type: z.literal("table"),
      title: text(TITLE_MAX).optional(),
      columns: z.array(text(LABEL_MAX)).min(1).max(TABLE_COLUMNS_MAX),
      rows: z
        .array(z.array(z.string().max(CELL_MAX)))
        .min(1)
        .max(TABLE_ROWS_MAX),
    })
    .refine(
      (table) => table.rows.every((row) => row.length === table.columns.length),
      "every row needs one cell per column"
    ),
  z.object({
    type: z.literal("checklist"),
    title: text(TITLE_MAX).optional(),
    items: z
      .array(z.object({ label: text(TEXT_MAX), done: z.boolean() }))
      .min(1)
      .max(CHECKLIST_MAX),
  }),
  z.object({
    type: z.literal("images"),
    images: z.array(imageInput).min(1).max(IMAGE_STRIP_MAX),
  }),
  z.object({
    type: z.literal("link"),
    url: webUrl,
    title: text(TITLE_MAX),
    description: text(TEXT_MAX).optional(),
  }),
]);
export type UiBlockInput = z.output<typeof uiBlockSchema>;

export const uiBlocksSchema = z.array(uiBlockSchema).min(1).max(BLOCKS_MAX);

/** Checked blocks, or the first problems in words an agent can fix. */
export const parseUiBlocks = (
  raw: unknown
): { blocks: UiBlockInput[]; ok: true } | { error: string; ok: false } => {
  const parsed = uiBlocksSchema.safeParse(raw);
  if (parsed.success) {
    return { ok: true, blocks: parsed.data };
  }
  const error = parsed.error.issues
    .slice(0, 4)
    .map((issue) => `${issue.path.join(".") || "blocks"}: ${issue.message}`)
    .join("; ");
  return { ok: false, error };
};

// ---- Confirming --------------------------------------------------------------------------

const POWER_WORDS: Record<PowerAction, string> = {
  shutdown:
    "Your computer will shut down now. Anything unsaved in other apps may be lost.",
  restart:
    "Your computer will restart now. Anything unsaved in other apps may be lost.",
  sleep: "Your computer will go to sleep now.",
};

/** Words in an "Ask me first" item that cover an action. */
const ASK_FIRST_WORDS: Partial<Record<BlockAction["kind"], RegExp>> = {
  open_url: /\b(?:link|links|website|web|browser|internet|url)/iu,
  open_app: /\b(?:app|apps|application|program|software)/iu,
  open_file: /\b(?:file|files|document)/iu,
  open_folder: /\b(?:folder|folders|file|files)/iu,
  run_routine: /\b(?:routine|routines|automation|run|running|schedule)/iu,
};

/** What an action does, in plain words (the confirm dialog, tooltips). */
export const actionSummary = (action: BlockAction): string => {
  switch (action.kind) {
    case "open_artifact":
      return "Opens it beside the chat.";
    case "open_file":
      return `Opens ${action.path} in its app.`;
    case "open_folder":
      return `Opens the folder ${action.path}.`;
    case "open_url":
      return `Opens ${action.url} in your browser.`;
    case "open_app":
      return `Opens the app ${action.app}.`;
    case "run_routine":
      return `Runs the routine "${action.name}" now.`;
    case "reply":
      return `Sends "${action.text}" as your reply.`;
    default:
      return POWER_WORDS[action.action];
  }
};

/**
 * The confirm dialog's words for an action, or undefined when a click is
 * enough: always for shutdown / restart / sleep, and for an action an item
 * of the agent's "Ask me first" list covers.
 */
export const confirmFor = (
  action: BlockAction,
  askFirst: readonly string[]
): string | undefined => {
  if (action.kind === "power") {
    return POWER_WORDS[action.action];
  }
  const words = ASK_FIRST_WORDS[action.kind];
  const item = words ? askFirst.find((entry) => words.test(entry)) : undefined;
  return item
    ? `${actionSummary(action)} You asked to be checked with first about: ${item}.`
    : undefined;
};

/** Whether the person must confirm (the web app checks again: power always). */
export const needsConfirm = (button: BlockButton): boolean =>
  button.action.kind === "power" || button.confirm !== undefined;
