// Pure helpers for a Markdown reply that is still being written
// (components/thread/streaming-text.tsx): what is finished, what to show of
// the unfinished end, and how fast to reveal it.

const FENCE = /^\s*```/u;

export interface StreamParts {
  /** Blocks that no longer change, in order. */
  finished: readonly string[];
  /** The block still being written ("" between two blocks). */
  tail: string;
}

/** The blocks `text` finishes from `start` on, and where the last one ends. */
const scanBlocks = (text: string, start: number) => {
  const blocks: string[] = [];
  let blockStart = start;
  let lineStart = start;
  let fenced = false;
  let end = text.indexOf("\n", lineStart);
  // Only whole lines can finish a block; the last one is still growing.
  while (end !== -1) {
    const line = text.slice(lineStart, end);
    const fence = FENCE.test(line);
    const closes = fence && fenced;
    fenced = fence ? !fenced : fenced;
    if (closes || (!fenced && line.trim() === "")) {
      const block = text.slice(blockStart, end);
      if (block.trim()) {
        blocks.push(block.trimEnd());
      }
      blockStart = end + 1;
    }
    lineStart = end + 1;
    end = text.indexOf("\n", lineStart);
  }
  return { blocks, end: blockStart };
};

/**
 * Splits a growing text into finished blocks and its tail. It remembers where
 * the last finished block ended and scans only what follows, so a chunk costs
 * the same however long the reply is. Text that changes before that point
 * starts over.
 */
export const createStreamSplitter = () => {
  let done = "";
  let finished: readonly string[] = [];
  return (text: string): StreamParts => {
    if (!text.startsWith(done)) {
      done = "";
      finished = [];
    }
    const { blocks, end } = scanBlocks(text, done.length);
    done = text.slice(0, end);
    if (blocks.length > 0) {
      finished = [...finished, ...blocks];
    }
    return { finished, tail: text.slice(end) };
  };
};

/** A line that is only the start of a block marker ("##", "-", "1.", "``"). */
const BARE_MARKER = /^\s*(?:#{1,6}|[-*+>]|\d{1,3}[.)]?|`{1,2})\s*$/u;
const OPEN_LINK = /\[(?<label>[^\]\n]*)(?:\](?:\([^)\s]*)?)?$/u;
const CODE_SPAN = /`[^`\n]*`/gu;
const TABLE_LINE = /^\s*\|/u;
const TABLE_DIVIDER = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/u;

const countOf = (text: string, mark: string) => text.split(mark).length - 1;

/** Closes `mark` when it is open at the end of the line, or drops a bare one. */
const closeMark = (line: string, mark: string): string => {
  if (countOf(line.replace(CODE_SPAN, ""), mark) % 2 === 0) {
    return line;
  }
  return line.endsWith(mark)
    ? line.slice(0, -mark.length)
    : `${line.trimEnd()}${mark}`;
};

const closeLine = (line: string): string => {
  const linked = line.replace(OPEN_LINK, "$<label>");
  const coded = closeMark(linked, "`");
  const bold = closeMark(coded, "**");
  // A lone "*" at the end is half of a marker.
  return bold.endsWith("*") && !bold.endsWith("**") ? bold.slice(0, -1) : bold;
};

const isFenceOpen = (lines: readonly string[]) =>
  lines.filter((line) => FENCE.test(line)).length % 2 === 1;

/** A table whose divider row hasn't arrived would first show as a paragraph. */
const withoutHalfTable = (lines: readonly string[]): readonly string[] => {
  let first = lines.length;
  while (first > 0 && TABLE_LINE.test(lines[first - 1] ?? "")) {
    first -= 1;
  }
  const rows = lines.length - first;
  const complete = rows === 0 || TABLE_DIVIDER.test(lines[first + 1] ?? "");
  return complete ? lines : lines.slice(0, first);
};

/**
 * The tail as it should look now: open **bold**, `code` and [links](…) read
 * as closed, and a marker whose content hasn't arrived isn't shown, so raw
 * Markdown never flashes by.
 */
export const closeOpenMarks = (tail: string): string => {
  const lines = tail.split("\n");
  if (isFenceOpen(lines)) {
    return BARE_MARKER.test(lines.at(-1) ?? "") && lines.length > 1
      ? lines.slice(0, -1).join("\n")
      : tail;
  }
  const last = lines.at(-1) ?? "";
  if (BARE_MARKER.test(last)) {
    return lines.slice(0, -1).join("\n");
  }
  const shown = withoutHalfTable(lines);
  if (shown.length < lines.length) {
    return shown.join("\n");
  }
  return [...lines.slice(0, -1), closeLine(last)].join("\n");
};

// ---- Reveal -------------------------------------------------------------------

/** Slowest reveal, in characters per second. */
const MIN_CHARS_PER_S = 60;
/** What has arrived is on screen after about this long. */
const DRAIN_MS = 280;
/** How quickly the speed follows a change in what is waiting. */
const EASE_MS = 140;
const MS_PER_S = 1000;
/** A word longer than this is revealed in pieces. */
const MAX_WORD = 40;
const SPACE = /\s/u;

export interface Reveal {
  /** Characters revealed so far (fractional between ticks). */
  length: number;
  /** Characters per second; unset before the first tick. */
  speed?: number;
}

/**
 * One tick of the reveal: a steady speed that empties the backlog in about
 * DRAIN_MS and changes gradually, so text that arrives in bursts reads as
 * one even stream.
 */
export const stepReveal = (
  { length, speed }: Reveal,
  total: number,
  elapsedMs: number
): Reveal => {
  const waiting = total - length;
  if (waiting <= 0) {
    return { length: total, speed };
  }
  const wanted = Math.max(MIN_CHARS_PER_S, (waiting * MS_PER_S) / DRAIN_MS);
  const next =
    speed === undefined
      ? wanted
      : speed + (wanted - speed) * Math.min(1, elapsedMs / EASE_MS);
  return {
    length: Math.min(total, length + (next * elapsedMs) / MS_PER_S),
    speed: next,
  };
};

/**
 * The end of the last whole word within `length`, so words appear complete.
 * `ended`: nothing more is coming, the last word is whole.
 */
export const wordEnd = (
  text: string,
  length: number,
  ended: boolean
): number => {
  const at = Math.min(text.length, Math.floor(length));
  if (at === text.length && ended) {
    return at;
  }
  for (let index = at; index > Math.max(0, at - MAX_WORD); index -= 1) {
    if (SPACE.test(text[index - 1] ?? "")) {
      return index;
    }
  }
  return at > MAX_WORD ? at : 0;
};

export const commonPrefixLength = (a: string, b: string): number => {
  if (b.startsWith(a)) {
    return a.length;
  }
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) {
    index += 1;
  }
  return index;
};

/**
 * Where the reveal stands once the text it reveals changed to `target`,
 * `shared` being the start both have in common. A rewrite mid-stream goes on
 * from the shared start; the finished message (`ended`) takes over as it is,
 * so a reply is never wiped and written out again as it lands.
 */
export const revealAfterChange = (
  revealed: number,
  shared: number,
  target: string,
  ended: boolean
): number => {
  if (revealed <= shared) {
    return revealed;
  }
  return ended ? target.length : shared;
};

// ---- Words --------------------------------------------------------------------

const WORDS = /\S+\s*|\s+/gu;
/** The newest words, each in its own element while it fades in. */
const FADING_WORDS = 30;
/** Older words join the plain text this many at a time. */
const SETTLE_STEP = 10;

/** The text's settled start as one string and its newest words, with keys. */
export const fadingWords = (
  text: string
): { settled: string; words: { key: number; text: string }[] } => {
  const all = text.match(WORDS) ?? [];
  const from =
    Math.floor(Math.max(0, all.length - FADING_WORDS) / SETTLE_STEP) *
    SETTLE_STEP;
  return {
    settled: all.slice(0, from).join(""),
    words: all
      .slice(from)
      .map((word, index) => ({ key: from + index, text: word })),
  };
};
