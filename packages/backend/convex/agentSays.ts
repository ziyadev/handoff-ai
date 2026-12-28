import type { Infer } from "convex/values";
import { v } from "convex/values";
import { z } from "zod";

// What an agent tells the person, stated by the agent itself (never guessed
// from its text): every worker report (report_result), specialist report
// (report) and request_human carries it as required tool fields. Task cards,
// Home, "Where are we?", the Inbox and the chat's back-report lines render
// from these fields; the agent's own text stays in the task thread under
// "Details". Old rows without them fall back to the agent's first line.
// Pure module: schema.ts and the web app import it.

/** What kind of message it is. */
export const SAYS_KINDS = [
  "done",
  "progress",
  "question",
  "choice",
  "steps-for-you",
  "setup-problem",
  "failed",
] as const;
export type SaysKind = (typeof SAYS_KINDS)[number];

/**
 * Whose setup a setup-problem is: `handoff-ai-login` = the AI sign-in
 * Handoff runs its agents on (the person reconnects it in Handoff),
 * `third-party` = the person's own account on another service (asked for
 * in a form), `tool` = a missing tool or a limit (Handoff's job).
 */
export const SETUP_ACCOUNTS = [
  "handoff-ai-login",
  "third-party",
  "tool",
] as const;
export type SetupAccount = (typeof SETUP_ACCOUNTS)[number];

/** One plain line for the person: at most this many characters. */
export const FOR_PERSON_MAX = 160;
/** Steps a person can take, not their instructions: at most this many. */
export const YOUR_STEPS_MAX = 5;
export const STEP_TEXT_MAX = 120;
export const SERVICE_MAX = 60;
const STEP_HREF_MAX = 500;

export const saysKindValidator = v.union(
  v.literal("done"),
  v.literal("progress"),
  v.literal("question"),
  v.literal("choice"),
  v.literal("steps-for-you"),
  v.literal("setup-problem"),
  v.literal("failed")
);

export const setupAccountValidator = v.union(
  v.literal("handoff-ai-login"),
  v.literal("third-party"),
  v.literal("tool")
);

export const yourStepValidator = v.object({
  text: v.string(),
  href: v.optional(v.string()),
});
export type YourStep = Infer<typeof yourStepValidator>;

export const agentSaysValidator = v.object({
  forPerson: v.string(),
  kind: saysKindValidator,
  /** The work is ready for the person as it is (a reviewer: it passes). */
  ready: v.boolean(),
  /** setup-problem: the service ("Google", "Shopify", "ffmpeg"). */
  service: v.optional(v.string()),
  account: v.optional(setupAccountValidator),
  /** steps-for-you: the person's own steps, as a checklist. */
  steps: v.optional(v.array(yourStepValidator)),
});
export type AgentSays = Infer<typeof agentSaysValidator>;

// ---- Tool fields (zod) --------------------------------------------------------------

type KindList = readonly [SaysKind, ...SaysKind[]];

export const REPORT_KINDS = [
  "done",
  "progress",
  "question",
  "steps-for-you",
  "setup-problem",
  "failed",
] as const satisfies KindList;

export const ASK_KINDS = [
  "question",
  "choice",
  "steps-for-you",
  "setup-problem",
] as const satisfies KindList;

const forPersonField = z
  .string()
  .trim()
  .min(1)
  .max(FOR_PERSON_MAX)
  .describe(
    `One plain line (<= ${FOR_PERSON_MAX} chars) a non-technical person reads on their task card, in their language. No file paths, commands, tool names or verdicts.`
  );

const serviceField = z
  .string()
  .trim()
  .min(1)
  .max(SERVICE_MAX)
  .optional()
  .describe(
    'setup-problem only: the service, e.g. "Google", "Shopify", "ffmpeg".'
  );

const accountField = z
  .enum(SETUP_ACCOUNTS)
  .optional()
  .describe(
    "setup-problem only: handoff-ai-login = the AI sign-in Handoff runs agents on (the person gets a Reconnect button); third-party = the person's own account on another service (ask for it in a form); tool = a missing tool or a limit (yours to solve, never the person's)."
  );

const KIND_HELP =
  "done, progress, question (needs an answer), choice (pick one), steps-for-you (steps only the person can take), setup-problem (a sign-in, an account, a missing tool), failed.";

/** The fields a report tool adds (worker report_result, specialist report). */
export const reportSaysFields = {
  forPerson: forPersonField,
  kind: z.enum(REPORT_KINDS).describe(KIND_HELP),
  ready: z
    .boolean()
    .describe(
      "true only when the work is ready for the person as it is; false while anything must still be fixed, or when you hand over steps instead of the result."
    ),
  service: serviceField,
  account: accountField,
};

const stepsField = z
  .array(
    z.object({
      text: z.string().trim().min(1).max(STEP_TEXT_MAX),
      href: z
        .string()
        .url()
        .max(STEP_HREF_MAX)
        .optional()
        .describe("Where the step happens (a sign-up page)."),
    })
  )
  .min(1)
  .max(YOUR_STEPS_MAX)
  .optional()
  .describe(
    `steps-for-you only: 1-${YOUR_STEPS_MAX} steps, one plain action each. Everything else you do yourself.`
  );

/** The fields request_human adds. */
export const askSaysFields = {
  forPerson: forPersonField,
  kind: z.enum(ASK_KINDS).describe(KIND_HELP),
  service: serviceField,
  account: accountField,
  steps: stepsField,
};

interface SaysInput {
  account?: SetupAccount;
  forPerson: string;
  kind: SaysKind;
  ready?: boolean;
  service?: string;
  steps?: readonly YourStep[];
}

/**
 * What's missing from the fields an agent sent, or null when they fit. An
 * ask (`withSteps`) of kind steps-for-you must list the steps.
 */
export const saysProblem = (
  input: SaysInput,
  withSteps = false
): string | null => {
  if (input.kind === "setup-problem" && !(input.service && input.account)) {
    return "kind setup-problem needs service and account.";
  }
  if (
    withSteps &&
    input.kind === "steps-for-you" &&
    (input.steps?.length ?? 0) === 0
  ) {
    return `kind steps-for-you needs steps (1-${YOUR_STEPS_MAX}).`;
  }
  return null;
};

/** The stored fields from a tool's input (only what the kind uses). */
export const toSays = (input: SaysInput): AgentSays => ({
  forPerson: input.forPerson.trim().slice(0, FOR_PERSON_MAX),
  kind: input.kind,
  ready: input.ready ?? false,
  ...(input.kind === "setup-problem" && input.service
    ? { service: input.service.trim() }
    : {}),
  ...(input.kind === "setup-problem" && input.account
    ? { account: input.account }
    : {}),
  ...(input.kind === "steps-for-you" && input.steps && input.steps.length > 0
    ? {
        steps: input.steps.slice(0, YOUR_STEPS_MAX).map((step) => ({
          text: step.text.trim(),
          ...(step.href ? { href: step.href } : {}),
        })),
      }
    : {}),
});

// ---- Setup problems -----------------------------------------------------------------

/** Where the person signs in again (Settings > AI subscription). */
export const RECONNECT_HREF = "/settings/ai-subscription";

/** The account a harness signs in with, as the person knows it. */
const SIGN_IN_SERVICE: Record<string, string> = {
  antigravity: "Google",
  "gemini-cli": "Google",
  "claude-code": "Claude",
  codex: "ChatGPT",
  "github-copilot": "GitHub Copilot",
  cursor: "Cursor",
};

/**
 * What a run blocked on its sign-in says (the runtime's typed auth failure,
 * sessions.blockFailedSession): a setup-problem on Handoff's own AI login.
 */
export const signInSays = (harnessId: string): AgentSays => {
  const service = SIGN_IN_SERVICE[harnessId] ?? harnessId;
  return {
    kind: "setup-problem",
    account: "handoff-ai-login",
    service,
    ready: false,
    forPerson: `Your ${service} sign-in needs a refresh. Reconnect it and the work goes on.`,
  };
};

/** Whether the fields ask the person to reconnect Handoff's AI login. */
export const isOwnSignIn = (says: AgentSays | null | undefined): boolean =>
  says?.kind === "setup-problem" && says.account === "handoff-ai-login";

/** request_human's refusal for a tool or limit (the lead reads it). */
export const INFRA_QUESTION_REFUSED =
  "request_human refused: that's a setup problem (a missing tool or a tool limit), which is Handoff's job, not a question for the person. Solve it yourself: have a worker install free tools it needs (no approval needed), work within the limit, or take another route. Ask the person only for decisions or facts only they have.";

/** request_human's refusal for a third-party account asked without a form. */
export const THIRD_PARTY_NEEDS_FORM =
  "request_human refused: ask for another service's account details in a form (questions), so the person can fill them in.";

/** Added to the lead's wake text when a worker hit a setup problem. */
export const infraWakeNote = (says: AgentSays): string => {
  if (says.account === "handoff-ai-login") {
    return "(a sign-in problem: never retry it and never ask for codes; another connected harness may take the work, otherwise Handoff shows the person one Reconnect button)";
  }
  if (says.account === "third-party") {
    return `(the person's ${says.service ?? "account"} is needed: ask them for it with request_human in a form)`;
  }
  return "(a setup problem: solve it yourself or take another route, e.g. have the worker install the free tool it needs; never ask the person about it)";
};

// ---- Fallback for old rows ----------------------------------------------------------

const MARKDOWN_LINK = /\[(?<label>[^\]]*)\]\([^)]*\)/gu;
const MARKUP = /\*\*|__|~~|`/gu;
const LEADING_MARK = /^\s*(?:#{1,6}|[-*•]|\d+[.)])\s+/u;
const WHITESPACE = /\s+/gu;
const ELLIPSIS = "…";

/** `text` clipped to `max` characters, on one line. */
export const clip = (text: string, max: number): string => {
  const line = text.replace(WHITESPACE, " ").trim();
  return line.length <= max
    ? line
    : `${line.slice(0, max - 1).trimEnd()}${ELLIPSIS}`;
};

/**
 * An agent's first line, for a row without fields (old data): its first
 * non-empty line, links as their label, without markdown, clipped.
 */
export const firstLine = (text: string | undefined, max: number): string => {
  const line =
    (text ?? "")
      .split("\n")
      .map((raw) =>
        raw.replace(MARKDOWN_LINK, "$<label>").replace(LEADING_MARK, "")
      )
      .find((raw) => raw.trim().length > 0) ?? "";
  return clip(line.replace(MARKUP, ""), max);
};

/** What the person reads: the agent's line, or its first line for old data. */
export const forPersonOf = (
  says: AgentSays | null | undefined,
  text: string | undefined,
  max: number
): string => (says ? clip(says.forPerson, max) : firstLine(text, max));
