// Setup problems are Handoff's job, never a question for the person (docs:
// the Home chat contract). A missing tool (Bun, a CLI, ffmpeg), a sign-in
// that failed or timed out, or a tool's own limit is something the lead
// solves or routes around: request_human refuses those questions
// (threadAttention.ts) and the lead's wake text says so (workerReports.ts).
// The one exception is a sign-in only the person can redo: it reaches them
// as one plain "Needs you" with a Reconnect button (taskCardModel.ts).
// Pure module: the web app imports it too.

export type InfraKind = "missing-tool" | "sign-in" | "tool-limit";

export interface InfraFix {
  /** Where the button goes (a settings page of the app). */
  href: string;
  /** "Reconnect Google". */
  label: string;
}

export interface InfraIssue {
  /** The sign-in's fix, when a person has to redo it. */
  fix?: InfraFix;
  kind: InfraKind;
}

/** Where the person signs in again (Settings > AI subscription). */
export const RECONNECT_HREF = "/settings/ai-subscription";

const TOOLING =
  /\b(?:bun|node(?:\.js)?|npm|npx|pnpm|yarn|python3?|pip3?|ffmpeg|imagemagick|brew|homebrew|git|playwright|chromium|puppeteer|libreoffice|pandoc|cli|sdk|package|dependenc(?:y|ies)|binary|runtime|command)\b/iu;
const MISSING =
  /\b(?:is|was|are|were|seems?|appears?)\s+(?:missing|not installed|unavailable|not available)\b|\bnot installed\b|\bisn't installed\b|\bcommand not found\b|\bno such (?:file|command)\b|\bENOENT\b|\bneeds? to be installed\b|\binstall(?:ing)? (?:it|them)\b|\bshould i (?:have a worker )?install\b/iu;
const SIGN_IN =
  /\bsign[- ]?in (?:failed|timed out|expired|was rejected|needed)|\blog[- ]?in (?:failed|timed out|expired|was rejected)|\b(?:re-?authenticate|re-?connect|re-?login|sign in again|log in again)\b|\b(?:auth(?:entication)?|oauth|token|credentials?) (?:failed|expired|rejected|missing)\b|\bunauthori[sz]ed\b|\b401\b/iu;
const TOOL_LIMIT =
  /\b(?:tool|api|model)?\s*(?:caps?|capped|limits?|quota)\b[^.]{0,40}\d|\b\d+\s*(?:chars?|characters|tokens|findings) (?:each|max|limit)\b|\brate[- ]limit(?:ed)?\b|\busage limit\b|\bquota\b/iu;

const PROVIDERS: readonly { label: string; pattern: RegExp }[] = [
  { label: "Google", pattern: /\b(?:google|gemini|antigravity)\b/iu },
  { label: "Claude", pattern: /\b(?:claude|anthropic)\b/iu },
  { label: "ChatGPT", pattern: /\b(?:chatgpt|openai|codex)\b/iu },
  { label: "GitHub Copilot", pattern: /\bcopilot\b/iu },
];

/** The sign-in's provider, when the text names one ("Google"). */
const providerOf = (text: string): string | undefined =>
  PROVIDERS.find((provider) => provider.pattern.test(text))?.label;

/**
 * What kind of setup problem `text` describes (a worker's report or
 * question, an orchestrator's question for a person), or null when it is
 * about the work itself.
 */
export const classifyInfraIssue = (
  text: string | undefined
): InfraIssue | null => {
  if (!text) {
    return null;
  }
  if (SIGN_IN.test(text)) {
    const provider = providerOf(text);
    return {
      kind: "sign-in",
      fix: {
        label: provider ? `Reconnect ${provider}` : "Reconnect",
        href: RECONNECT_HREF,
      },
    };
  }
  if (MISSING.test(text) && TOOLING.test(text)) {
    return { kind: "missing-tool" };
  }
  if (TOOL_LIMIT.test(text)) {
    return { kind: "tool-limit" };
  }
  return null;
};

/** request_human's refusal for a setup question (the lead reads it). */
export const INFRA_QUESTION_REFUSED =
  "request_human refused: that's a setup problem (a missing tool or a tool limit), which is Handoff's job, not a question for the person. Solve it yourself: have a worker install free tools it needs (no approval needed), work within the limit, or take another route. Ask the person only for decisions or facts only they have.";

/** Added to the lead's wake text when a worker hit a setup problem. */
export const infraWakeNote = (issue: InfraIssue): string =>
  issue.kind === "sign-in"
    ? "(a sign-in problem: never retry it and never ask for codes; another connected harness may take the work, otherwise Handoff shows the person one Reconnect button)"
    : "(a setup problem: solve it yourself or take another route, e.g. have the worker install the free tool it needs; never ask the person about it)";
