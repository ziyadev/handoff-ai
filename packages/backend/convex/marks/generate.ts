import { ConvexError } from "convex/values";
import { compose, markSlug } from "./compose";
import { MARK_SCHEMA, repairPrompt, SYSTEM_PROMPT, userPrompt } from "./prompt";
import { TEXT_MAX } from "./schema";
import type { MarkSpec } from "./types";
import { validate } from "./validate";

/** Draws a mark with a model, repairs it, and falls back to the composer. */

export interface MarkMessage {
  content: string;
  role: "assistant" | "user";
}

/** Any model: takes the conversation so far, returns the JSON text of a mark. */
export type MarkModel = (request: {
  messages: MarkMessage[];
  schema: typeof MARK_SCHEMA;
  system: string;
}) => Promise<string>;

export interface GeneratedMark {
  from: "composer" | "model";
  mark: MarkSpec;
  /** Model answers that were checked (0 when it couldn't be reached). */
  rounds: number;
}

export interface MarkSubject {
  description: string;
  name: string;
  /** Marks the new one must not look like. */
  taken: readonly MarkSpec[];
  /** Counts up with every "try again", so the composer draws another one. */
  variant?: number;
}

/** One draft and up to two repairs. */
const MAX_ROUNDS = 3;
/** Longest answer worth parsing; a mark is well under 3k characters. */
const MAX_ANSWER = 20_000;

/** The mark in `text`, under the agent's own name; null when it isn't JSON. */
const readMark = (text: string, name: string): unknown => {
  const json = text
    .slice(0, MAX_ANSWER)
    .slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    const raw: unknown = JSON.parse(json);
    if (typeof raw !== "object" || raw === null) {
      return null;
    }
    // Library only: a stored spec has no hand-drawn small shapes (stored.ts).
    const { small: _small, ...mark } = raw as Record<string, unknown>;
    return {
      ...mark,
      id: markSlug(name),
      name: name.trim().slice(0, TEXT_MAX.name) || "Agent",
    };
  } catch {
    return null;
  }
};

/**
 * One draft and up to two repairs, then the composer. Never returns a mark
 * from the model that failed a check. Throws only a ConvexError from the
 * model (the person has to fix something first, e.g. sign in); any other
 * failure gets the composer.
 */
export const generateMark = async (
  subject: MarkSubject,
  model: MarkModel
): Promise<GeneratedMark> => {
  const { description, name, taken, variant = 0 } = subject;
  const composed = (rounds: number): GeneratedMark => ({
    from: "composer",
    mark: compose(name, description, taken, variant),
    rounds,
  });
  const attempt = async (
    messages: MarkMessage[],
    round: number
  ): Promise<GeneratedMark> => {
    const text = await model({
      messages,
      schema: MARK_SCHEMA,
      system: SYSTEM_PROMPT,
    });
    const raw = readMark(text, name);
    const report = validate(raw, taken);
    if (report.ok) {
      return { from: "model", mark: raw as MarkSpec, rounds: round };
    }
    if (round === MAX_ROUNDS) {
      return composed(round);
    }
    return await attempt(
      [
        ...messages,
        { role: "assistant", content: text.slice(0, MAX_ANSWER) },
        { role: "user", content: repairPrompt(report) },
      ],
      round + 1
    );
  };
  try {
    return await attempt(
      [{ role: "user", content: userPrompt(name, description, taken) }],
      1
    );
  } catch (error) {
    if (error instanceof ConvexError) {
      throw error;
    }
    // The model is unreachable; the composer doesn't need it.
    return composed(0);
  }
};
