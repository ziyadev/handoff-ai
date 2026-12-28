import type { Infer } from "convex/values";
import { v } from "convex/values";
import { z } from "zod";
import {
  DEPARTMENT_NAME_MAX,
  MANAGER_ABOUT_MAX,
  MANAGER_IDEAS_MAX,
  MANAGER_NAME_MAX,
} from "./businessManagerModel";
import type { CommandRisk } from "./computerCommandModel";
import {
  COMMAND_MAX,
  COMMAND_SHELLS,
  commandRisk,
  MAX_TIMEOUT_SECONDS,
  SAYS_MAX,
} from "./computerCommandModel";
import { isAbsolutePath, isWebUrl } from "./linkModel";

// UI blocks an agent attaches to its message (show_ui): a few buttons, quick
// replies, a key-value summary, a small table, a checklist, images or a link
// card. Declarative data only, checked here on the server and drawn by the
// web app with design-system components (components/ui-blocks): never HTML,
// never code. Nothing in a block runs by itself: every action waits for a
// person's click. "Do this on my computer" (`run_on_computer`) carries the
// agent's plain sentence and the command behind it: the person confirms the
// sentence the first time, every time when the command is destructive, and
// a blocked command never becomes a button (computerCommandModel.ts).
// Opening a link or a file stays a built-in shortcut. Kept free of server
// imports: the web app uses the same types.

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
const REPLY_MAX = 500;

// ---- Stored shape (Convex) ---------------------------------------------------------------

export const blockActionValidator = v.union(
  v.object({ kind: v.literal("open_artifact"), artifactId: v.id("artifacts") }),
  v.object({ kind: v.literal("open_file"), path: v.string() }),
  v.object({ kind: v.literal("open_folder"), path: v.string() }),
  v.object({ kind: v.literal("open_url"), url: v.string() }),
  v.object({
    kind: v.literal("run_on_computer"),
    /** The plain sentence the person confirms ("Lock your screen"). */
    says: v.string(),
    /** What runs, written by the agent for this computer (behind Details). */
    command: v.string(),
    shell: v.union(
      v.literal("powershell"),
      v.literal("zsh"),
      v.literal("bash")
    ),
    timeoutSeconds: v.optional(v.number()),
    /** Set by the server: confirm on every click, and why. */
    destructive: v.optional(v.string()),
  }),
  /** Retired: buttons from before `run_on_computer`. Shown, never run. */
  v.object({ kind: v.literal("open_app"), app: v.string() }),
  v.object({
    kind: v.literal("run_routine"),
    routineId: v.id("routines"),
    name: v.string(),
  }),
  v.object({ kind: v.literal("reply"), text: v.string() }),
  /** The Home lead's offer: one agent that runs the person's business. */
  v.object({
    kind: v.literal("create_manager"),
    name: v.string(),
    about: v.optional(v.string()),
    departments: v.optional(v.array(v.string())),
  }),
  /** Retired, like `open_app`. */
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
const NO_NUL = /^[^\0]+$/u;

/** Why the guardrails refuse a command (for the agent's error). */
const blockedReason = (command: string): string => {
  const risk: CommandRisk = commandRisk(command);
  return risk.level === "blocked" ? risk.reason : "";
};

/** A command the guardrails refuse never becomes a button. */
const runnable = (command: string): boolean =>
  commandRisk(command).level !== "blocked";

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
    kind: z.literal("run_on_computer"),
    says: text(SAYS_MAX).describe(
      'What happens, in plain words for the person ("Lock your screen").'
    ),
    command: z
      .string()
      .trim()
      .min(1)
      .max(COMMAND_MAX)
      .regex(NO_NUL)
      .refine(runnable, {
        error: (issue) =>
          `Handoff never runs this: ${blockedReason(String(issue.input))} Find a safer way.`,
      })
      .describe("The command for this computer, in `shell`."),
    shell: z.enum(COMMAND_SHELLS),
    timeoutSeconds: z.number().int().min(1).max(MAX_TIMEOUT_SECONDS).optional(),
  }),
  z.object({
    kind: z.literal("run_routine"),
    routineId: z.string().min(1).describe("A routine's id."),
  }),
  z.object({ kind: z.literal("reply"), text: text(REPLY_MAX) }),
  z.object({
    kind: z.literal("create_manager"),
    name: text(MANAGER_NAME_MAX).describe(
      'The manager\'s name, from the business: "Riyadh Shop Manager".'
    ),
    about: text(MANAGER_ABOUT_MAX)
      .optional()
      .describe('The business in their words: "your phone shop in Riyadh".'),
    departments: z
      .array(text(DEPARTMENT_NAME_MAX))
      .max(MANAGER_IDEAS_MAX)
      .optional()
      .describe("Departments it will likely need first (names only)."),
  }),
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

/** The stored form of a `run_on_computer` action: the server's risk check. */
export const withRisk = (
  action: Extract<BlockActionInput, { kind: "run_on_computer" }>
): Extract<BlockAction, { kind: "run_on_computer" }> => {
  const risk = commandRisk(action.command);
  return {
    kind: "run_on_computer",
    says: action.says,
    command: action.command,
    shell: action.shell,
    ...(action.timeoutSeconds ? { timeoutSeconds: action.timeoutSeconds } : {}),
    ...(risk.level === "destructive" ? { destructive: risk.reason } : {}),
  };
};

/** Words in an "Ask me first" item that cover an action. */
const ASK_FIRST_WORDS: Partial<Record<BlockAction["kind"], RegExp>> = {
  open_url: /\b(?:link|links|website|web|browser|internet|url)/iu,
  open_file: /\b(?:file|files|document)/iu,
  open_folder: /\b(?:folder|folders|file|files)/iu,
  run_routine: /\b(?:routine|routines|automation|run|running|schedule)/iu,
};

const TRAILING_STOP = /[.!\s]+$/u;
const RETIRED =
  "This button is from an older version of Handoff. Ask the agent again.";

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
    case "run_on_computer":
      return `${action.says.replace(TRAILING_STOP, "")}.`;
    case "run_routine":
      return `Runs the routine "${action.name}" now.`;
    case "reply":
      return `Sends "${action.text}" as your reply.`;
    case "create_manager":
      return `Creates ${action.name}: one agent that runs your business and adds teams when the work needs them.`;
    default:
      return RETIRED;
  }
};

/**
 * The confirm dialog's words for an action the agent's "Ask me first" list
 * covers, or undefined. (`run_on_computer` confirms through its own flow:
 * the first time, and every time when destructive.)
 */
export const confirmFor = (
  action: BlockAction,
  askFirst: readonly string[]
): string | undefined => {
  const words = ASK_FIRST_WORDS[action.kind];
  const item = words ? askFirst.find((entry) => words.test(entry)) : undefined;
  return item
    ? `${actionSummary(action)} You asked to be checked with first about: ${item}.`
    : undefined;
};

/** Buttons from before `run_on_computer`: shown, never run. */
export const isRetiredAction = (action: BlockAction): boolean =>
  action.kind === "open_app" || action.kind === "power";
