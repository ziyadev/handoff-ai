import { cn } from "cn";
import type { ReactNode } from "react";
import { memo, useCallback, useMemo, useState } from "react";
import { FileChip } from "#/components/files/file-chip.tsx";
import { useFileOpener } from "#/components/files/file-opener.ts";
import { CopyButton } from "#/components/thread/copy-button.tsx";
import { ThreadLink } from "#/components/thread/thread-link.tsx";
import { MessageBody } from "#/components/thread/thread-parts.tsx";
import { useTaskTitles } from "#/components/thread/thread-refs.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import {
  BARE_PATH_SOURCE,
  FILE_URL_SOURCE,
  localPathOf,
} from "#/lib/presented-files.ts";
import { plainTaskRefs } from "#/lib/task-refs.ts";

// A small, safe Markdown renderer for agent messages. It builds React
// elements only (never HTML strings), so text can't inject markup, and links
// are limited to http(s). Supports paragraphs, headings, bullet and numbered
// lists, block quotes, fenced code, tables, and inline **bold**, *italic*,
// `code`, [links](https://…) and bare URLs (shown with a short label). Plain text still gets @mentions via MessageBody.
// Files the message, its task or its chat presented show as chips where the
// text names them (a path, or just "orders.md"); task codes read as the
// task's name, linked (lib/task-refs.ts).

type MarkdownBlock =
  | { type: "paragraph"; text: string }
  | { type: "heading"; text: string }
  | { type: "code"; lang: string; text: string }
  | { type: "quote"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | {
      type: "table";
      align: TableAlign[];
      header: string[];
      rows: string[][];
    };

type TableAlign = "left" | "center" | "right";

const FENCE = /^\s*```/u;
const FENCE_LANG = /^\s*```\s*(?<lang>[\w+#.-]*)/u;
const HEADING = /^#{1,6}\s+(?<text>.+)$/u;
const BULLET = /^\s*[-*+]\s+(?<text>.+)$/u;
const NUMBERED = /^\s*\d+[.)]\s+(?<text>.+)$/u;
const QUOTE = /^\s*>\s?(?<text>.*)$/u;
const TABLE_ROW = /^\s*\|?.*\|.*$/u;
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/u;
const SAFE_URL = /^https?:\/\//iu;
/** A link to a task in this app (`/threads/hnd-12`). */
const TASK_PATH = /^\/threads\/(?<param>hnd-\d{1,9})$/iu;
/** Spelled out: a template literal can't hold a bare one. */
const BACKTICK = "`";
const INLINE = new RegExp(
  String.raw`(?<code>${BACKTICK}[^${BACKTICK}\n]+${BACKTICK})|\*\*(?<strong>[^*\n]+?)\*\*|__(?<strong2>[^_\n]+?)__|(?<![*\w])\*(?<em>[^*\s][^*\n]*?)\*(?![*\w])|\[(?<label>[^\]\n]+)\]\((?:<(?<angle>[^>\n]+)>|(?<url>[^)\s]+))\)|(?<bare>https?:\/\/[^\s<>()${BACKTICK}]+[^\s<>()${BACKTICK}.,;:!?'"])|(?<fileUrl>${FILE_URL_SOURCE})|(?<path>${BARE_PATH_SOURCE})`,
  "gu"
);

const GITHUB_REF =
  /^https?:\/\/github\.com\/(?<owner>[\w.-]+)\/(?<repo>[\w.-]+)\/(?:(?:pull|issues)\/(?<number>\d+)|commit\/(?<sha>[0-9a-f]{7,40})|(?:blob|tree)\/[^/]+\/(?<path>.+))/iu;
const URL_LABEL_MAX = 48;
const SHORT_SHA = 7;

/**
 * A readable label for a pasted URL: GitHub PRs/issues as `repo#12`,
 * commits as a short sha, files as their path, anything else as host + path
 * (clipped), so long links don't flood a short message.
 */
export const linkLabel = (url: string): string => {
  const github = GITHUB_REF.exec(url)?.groups;
  if (github?.number) {
    return `${github.repo}#${github.number}`;
  }
  if (github?.sha) {
    return `${github.repo}@${github.sha.slice(0, SHORT_SHA)}`;
  }
  if (github?.path) {
    return github.path.split("#")[0] ?? github.path;
  }
  try {
    const parsed = new URL(url);
    const label = `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
    return label.length > URL_LABEL_MAX
      ? `${label.slice(0, URL_LABEL_MAX - 1)}…`
      : label;
  } catch {
    return url;
  }
};

interface Read {
  block: MarkdownBlock;
  next: number;
}

/** Consecutive lines matching `pattern`, as their captured `text`. */
const takeMatching = (lines: string[], start: number, pattern: RegExp) => {
  const texts: string[] = [];
  let index = start;
  while (index < lines.length) {
    const text = pattern.exec(lines[index] ?? "")?.groups?.text;
    if (text === undefined) {
      break;
    }
    texts.push(text);
    index += 1;
  }
  return { texts, next: index };
};

const readFence = (lines: string[], start: number): Read | null => {
  if (!FENCE.test(lines[start] ?? "")) {
    return null;
  }
  const lang = FENCE_LANG.exec(lines[start] ?? "")?.groups?.lang ?? "";
  const code: string[] = [];
  let index = start + 1;
  while (index < lines.length && !FENCE.test(lines[index] ?? "")) {
    code.push(lines[index] ?? "");
    index += 1;
  }
  return {
    block: { type: "code", lang, text: code.join("\n") },
    next: index + 1,
  };
};

const readHeading = (lines: string[], start: number): Read | null => {
  const text = HEADING.exec(lines[start] ?? "")?.groups?.text;
  return text === undefined
    ? null
    : { block: { type: "heading", text }, next: start + 1 };
};

const readList = (lines: string[], start: number): Read | null => {
  const line = lines[start] ?? "";
  const pattern = [BULLET, NUMBERED].find((item) => item.test(line));
  if (!pattern) {
    return null;
  }
  const { texts, next } = takeMatching(lines, start, pattern);
  return {
    block: { type: "list", ordered: pattern === NUMBERED, items: texts },
    next,
  };
};

const readQuote = (lines: string[], start: number): Read | null => {
  if (!QUOTE.test(lines[start] ?? "")) {
    return null;
  }
  const { texts, next } = takeMatching(lines, start, QUOTE);
  return { block: { type: "quote", text: texts.join("\n") }, next };
};

/** Cells of a table row: edge pipes dropped, `\|` kept as a literal pipe. */
const splitRow = (line: string): string[] => {
  const cells: string[] = [];
  let current = "";
  const body = line.trim();
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === "\\" && body[index + 1] === "|") {
      current += "|";
      index += 1;
    } else if (char === "|") {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  if (body.startsWith("|")) {
    cells.shift();
  }
  if (body.endsWith("|") && !body.endsWith("\\|")) {
    cells.pop();
  }
  return cells.map((cell) => cell.trim());
};

const alignOf = (cell: string): TableAlign => {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  if (left && right) {
    return "center";
  }
  return right ? "right" : "left";
};

/** A GFM table: a header row, an alignment row (`| --- | :-: |`), body rows. */
const readTable = (lines: string[], start: number): Read | null => {
  const head = lines[start] ?? "";
  const divider = lines[start + 1] ?? "";
  if (
    !(TABLE_ROW.test(head) && head.includes("|") && TABLE_DIVIDER.test(divider))
  ) {
    return null;
  }
  const header = splitRow(head);
  const dividerCells = splitRow(divider);
  if (header.length !== dividerCells.length) {
    return null;
  }
  const rows: string[][] = [];
  let index = start + 2;
  while (
    index < lines.length &&
    (lines[index] ?? "").trim() !== "" &&
    (lines[index] ?? "").includes("|")
  ) {
    const cells = splitRow(lines[index] ?? "");
    rows.push(header.map((_, column) => cells[column] ?? ""));
    index += 1;
  }
  return {
    block: { type: "table", align: dividerCells.map(alignOf), header, rows },
    next: index,
  };
};

const startsBlock = (line: string) =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  BULLET.test(line) ||
  NUMBERED.test(line) ||
  QUOTE.test(line);

const readParagraph = (lines: string[], start: number): Read => {
  const text: string[] = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.trim() === "" || (text.length > 0 && startsBlock(line))) {
      break;
    }
    text.push(line);
    index += 1;
  }
  return { block: { type: "paragraph", text: text.join("\n") }, next: index };
};

const READERS = [
  readFence,
  readHeading,
  readList,
  readQuote,
  readTable,
] as const;

const parseBlocks = (source: string): MarkdownBlock[] => {
  const blocks: MarkdownBlock[] = [];
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  let index = 0;
  while (index < lines.length) {
    if ((lines[index] ?? "").trim() === "") {
      index += 1;
      continue;
    }
    let read: Read | null = null;
    for (const reader of READERS) {
      read = reader(lines, index);
      if (read) {
        break;
      }
    }
    read ??= readParagraph(lines, index);
    blocks.push(read.block);
    index = read.next;
  }
  return blocks;
};

const CODE_CLASS =
  "bg-surface-2 rounded-sm px-1 font-mono text-[0.92em] tracking-[-0.01em]";

const LINK_CLASS = "text-brand underline-offset-3 hover:underline";

/**
 * A local path a piece of inline Markdown names, if any: a link to a path or
 * a `file://` URL, a `file://` URL, a code span or bare text that is a whole
 * absolute path. It shows as a chip when it is one of the files the message
 * presents (`FileChip`), else as it would anyway.
 */
const localFileIn = (
  groups: Record<string, string | undefined>
): { label?: string; path: string } | undefined => {
  const target = groups.url ?? groups.angle;
  if (target !== undefined) {
    const path = localPathOf(target);
    return path ? { label: groups.label, path } : undefined;
  }
  const spoken = groups.fileUrl ?? groups.path ?? groups.code?.slice(1, -1);
  const path = spoken === undefined ? undefined : localPathOf(spoken);
  return path ? { path } : undefined;
};

/** One inline Markdown match as React, file chips aside. */
const plainNode = (match: RegExpMatchArray, key: number): ReactNode => {
  const groups = match.groups ?? {};
  const bold = groups.strong ?? groups.strong2;
  const target = groups.url ?? groups.angle;
  if (groups.code) {
    return (
      <code className={CODE_CLASS} key={key}>
        {groups.code.slice(1, -1)}
      </code>
    );
  }
  if (bold) {
    return (
      <strong className="font-semibold" key={key}>
        <InlineMarkdown text={bold} />
      </strong>
    );
  }
  if (groups.em) {
    return (
      <em key={key}>
        <InlineMarkdown text={groups.em} />
      </em>
    );
  }
  const task = target ? TASK_PATH.exec(target)?.groups?.param : undefined;
  if (task) {
    return (
      <ThreadLink
        className={LINK_CLASS}
        key={key}
        threadId={task.toLowerCase()}
      >
        {groups.label}
      </ThreadLink>
    );
  }
  if (target && SAFE_URL.test(target)) {
    return (
      <a
        className={LINK_CLASS}
        href={target}
        key={key}
        rel="noopener noreferrer"
        target="_blank"
      >
        {groups.label}
      </a>
    );
  }
  if (groups.bare) {
    return (
      <a
        className={LINK_CLASS}
        href={groups.bare}
        key={key}
        rel="noopener noreferrer"
        target="_blank"
        title={groups.bare}
      >
        {linkLabel(groups.bare)}
      </a>
    );
  }
  // A link that goes nowhere a browser can: its words.
  return (
    <MessageBody body={target ? (groups.label ?? "") : match[0]} key={key} />
  );
};

/** One inline Markdown match as React. */
const inlineNode = (match: RegExpMatchArray, key: number): ReactNode => {
  const plain = plainNode(match, key);
  const groups = match.groups ?? {};
  const file = localFileIn(groups);
  if (file) {
    return (
      <FileChip key={key} label={file.label} path={file.path}>
        {plain}
      </FileChip>
    );
  }
  // `orders.md` in a code span: a chip when it's a file presented here.
  if (groups.code) {
    return (
      <FileChip key={key} name={groups.code.slice(1, -1)}>
        {plain}
      </FileChip>
    );
  }
  return plain;
};

/**
 * Plain prose with the names of files presented here ("The list is in
 * orders.md") as chips; the rest gets @mentions via MessageBody.
 */
const Prose = ({ text }: { text: string }) => {
  const pattern = useFileOpener()?.namePattern;
  if (!pattern) {
    return <MessageBody body={text} />;
  }
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    if (start > last) {
      nodes.push(<MessageBody body={text.slice(last, start)} key={last} />);
    }
    nodes.push(
      <FileChip key={start} name={match[0]}>
        <MessageBody body={match[0]} />
      </FileChip>
    );
    last = start + match[0].length;
  }
  if (last < text.length) {
    nodes.push(<MessageBody body={text.slice(last)} key={last} />);
  }
  return <>{nodes}</>;
};

/**
 * Inline Markdown (`code`, **bold**, *italic*, [links](…), bare URLs, local
 * file paths as chips) with @mentions, for one-line text such as card
 * summaries.
 */
export const InlineMarkdown = memo(({ text: raw }: { text: string }) => {
  const titles = useTaskTitles();
  const text = titles ? plainTaskRefs(raw, titles) : raw;
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index;
    if (start > last) {
      nodes.push(<Prose key={last} text={text.slice(last, start)} />);
    }
    nodes.push(inlineNode(match, start));
    last = start + match[0].length;
  }
  if (last < text.length) {
    nodes.push(<Prose key={last} text={text.slice(last)} />);
  }
  return <>{nodes}</>;
});
InlineMarkdown.displayName = "InlineMarkdown";

const ALIGN_CLASS: Record<TableAlign, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

const Table = ({
  block,
}: {
  block: Extract<MarkdownBlock, { type: "table" }>;
}) => (
  <div className="overflow-x-auto rounded-lg border">
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr>
          {block.header.map((cell, column) => (
            <th
              className={cn(
                "text-fg-2 border-divider h-[38px] border-b px-2.5 text-xs font-medium",
                ALIGN_CLASS[block.align[column] ?? "left"]
              )}
              // biome-ignore lint/suspicious/noArrayIndexKey: cells of a static string never reorder
              key={column}
              scope="col"
            >
              <InlineMarkdown text={cell} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="[&_tr:last-child_td]:border-b-0">
        {block.rows.map((row, rowIndex) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows of a static string never reorder
          <tr className="hover:bg-surface-2" key={rowIndex}>
            {row.map((cell, column) => (
              <td
                className={cn(
                  "border-divider min-h-9 border-b px-2.5 py-1.5 align-top [overflow-wrap:anywhere]",
                  ALIGN_CLASS[block.align[column] ?? "left"]
                )}
                // biome-ignore lint/suspicious/noArrayIndexKey: cells of a static string never reorder
                key={column}
              >
                <InlineMarkdown text={cell} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const CODE_BLOCK =
  "bg-sunken overflow-x-auto border px-3 font-mono text-xs leading-[1.6] whitespace-pre";
/** Longer code can be folded down to its first FOLDED_LINES. */
const FOLDABLE_LINES = 24;
const FOLDED_LINES = 12;

const lineBreakAt = (text: string, lines: number) => {
  let at = -1;
  for (let line = 0; line < lines; line += 1) {
    at = text.indexOf("\n", at + 1);
    if (at === -1) {
      return -1;
    }
  }
  return at;
};

/** The bar over fenced code: its language and a copy button. */
const CodeHeader = ({ lang, text }: { lang: string; text: string }) => (
  <div className="border-divider flex h-8 items-center gap-2 border-b pr-1 pl-3">
    <span className="text-fg-3 flex-1 truncate font-mono text-[11.5px] lowercase">
      {lang || "code"}
    </span>
    <CopyButton label="Copy code" text={text} />
  </div>
);

/** Fenced code: a language bar; long code shows in full and can be folded away. */
const CodeBlock = ({ lang, text }: { lang: string; text: string }) => {
  const [open, setOpen] = useState(true);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  if (lineBreakAt(text, FOLDABLE_LINES) === -1) {
    return (
      <div
        className="group/copy bg-sunken overflow-hidden rounded-lg border"
        data-copy-group
      >
        <CodeHeader lang={lang} text={text} />
        <pre className={cn(CODE_BLOCK, "border-0 py-2.5")}>{text}</pre>
      </div>
    );
  }
  const cut = lineBreakAt(text, FOLDED_LINES);
  return (
    <div
      className="group/copy bg-sunken relative overflow-hidden rounded-lg border"
      data-copy-group
    >
      <CodeHeader lang={lang} text={text} />
      <pre className={cn(CODE_BLOCK, "border-0 pt-2.5")}>
        {text.slice(0, cut)}
      </pre>
      <Collapse open={open}>
        <pre className={cn(CODE_BLOCK, "border-0")}>{text.slice(cut + 1)}</pre>
      </Collapse>
      <button
        aria-expanded={open}
        className="text-fg-3 hover:text-foreground border-divider mt-1.5 flex h-7 w-full items-center border-t px-3 text-xs transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
        onClick={toggle}
        type="button"
      >
        {open ? "Show less" : "Show all"}
      </button>
    </div>
  );
};

const Block = ({ block }: { block: MarkdownBlock }) => {
  if (block.type === "table") {
    return <Table block={block} />;
  }
  if (block.type === "code") {
    return <CodeBlock lang={block.lang} text={block.text} />;
  }
  if (block.type === "heading") {
    return (
      <p className="font-semibold" dir="auto">
        <InlineMarkdown text={block.text} />
      </p>
    );
  }
  if (block.type === "quote") {
    return (
      <blockquote
        className="text-fg-2 border-l-2 pl-3 whitespace-pre-line"
        dir="auto"
      >
        <InlineMarkdown text={block.text} />
      </blockquote>
    );
  }
  if (block.type === "list") {
    const Tag = block.ordered ? "ol" : "ul";
    return (
      <Tag
        className={cn(
          "flex flex-col gap-0.5 pl-5",
          block.ordered ? "list-decimal" : "list-disc"
        )}
      >
        {block.items.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: items of a static string never reorder
          <li dir="auto" key={index}>
            <InlineMarkdown text={item} />
          </li>
        ))}
      </Tag>
    );
  }
  return (
    // dir="auto": Arabic or Hebrew text reads right to left, punctuation and all.
    <p className="whitespace-pre-line" dir="auto">
      <InlineMarkdown text={block.text} />
    </p>
  );
};

/** Renders Markdown text as safe React elements. Block-level: place in a div. */
export const Markdown = memo(
  ({ className, text }: { className?: string; text: string }) => {
    const blocks = useMemo(() => parseBlocks(text), [text]);
    return (
      // data-selectable: message text stays selectable in the desktop app.
      <div className={cn("flex flex-col gap-1.5", className)} data-selectable>
        {blocks.map((block, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks of a static string never reorder
          <Block block={block} key={index} />
        ))}
      </div>
    );
  }
);
Markdown.displayName = "Markdown";
