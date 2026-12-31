/**
 * Files agents download in the Browser (docs/browser.md "Downloads"). The
 * Browser is the person's own Chrome, reached through Handoff's extension,
 * which can't tell Chrome where to save (that takes a browser-level
 * DevTools connection). So an agent tab's download is followed instead:
 *
 * - Its `Page.downloadWillBegin` names it (`begin`); only agent tabs are
 *   watched, so every download here is an agent's.
 * - Once Chrome saved it in its own folder, the extension says where
 *   (`saved`): the file is copied under its own name to
 *   `<dataDir>/presented/browser/downloads`, its path given to the agent
 *   with its next answer (a PDF's text is read too, `readPdf`, into a
 *   `.txt` beside it), and Chrome's copy and entry are removed.
 */
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { extname, join } from "node:path";
import type { DownloadReport, PdfReport } from "../browser-notes.ts";

/** The longest PDF read for its text. */
const MAX_PDF_BYTES = 50 * 1024 * 1024;
/** The longest a PDF's text is waited for. */
const PDF_READ_MS = 20_000;
/** Downloads remembered at most (the oldest reported ones go first). */
const MAX_DOWNLOADS = 200;
const MAX_NAME_LENGTH = 120;
const PDF_MAGIC = "%PDF-";

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters aren't allowed in file names.
const UNSAFE_NAME = /[\u0000-\u001f<>:"/\\|?*]+/gu;
const EDGE_DOTS = /^[.\s]+|[.\s]+$/gu;

/** A file name that is safe on every OS (no folders, no reserved signs). */
export const safeFileName = (raw: string, fallback = "download"): string => {
  const cleaned = raw.replace(UNSAFE_NAME, "_").replace(EDGE_DOTS, "");
  if (!cleaned) {
    return fallback;
  }
  if (cleaned.length <= MAX_NAME_LENGTH) {
    return cleaned;
  }
  const ext = extname(cleaned).slice(0, 16);
  return `${cleaned.slice(0, MAX_NAME_LENGTH - ext.length)}${ext}`;
};

/** `name` in `dir`, or `name (2)`… when that is taken or reserved. */
const freeName = (
  dir: string,
  name: string,
  reserved: ReadonlySet<string>
): string => {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = name;
  for (let copy = 2; ; copy += 1) {
    if (
      !(reserved.has(join(dir, candidate)) || existsSync(join(dir, candidate)))
    ) {
      return candidate;
    }
    candidate = `${stem} (${copy})${ext}`;
  }
};

const startsWithPdf = (path: string): boolean => {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const head = Buffer.alloc(PDF_MAGIC.length);
    readSync(fd, head, 0, head.length, 0);
    return head.toString("latin1") === PDF_MAGIC;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
};

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`took longer than ${Math.round(ms / 1000)} s`)),
      ms
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

/**
 * A PDF's text (pdf.js, through unpdf), with its page count, written to
 * `textPath` when given. Never throws: what went wrong is in `error`.
 */
export const readPdf = async (
  bytes: Uint8Array,
  textPath?: string
): Promise<PdfReport> => {
  if (bytes.byteLength > MAX_PDF_BYTES) {
    return { error: "it is too large to read here" };
  }
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const { totalPages, text } = await withTimeout(
      (async () => {
        const document = await getDocumentProxy(bytes, { verbosity: 0 });
        return await extractText(document, { mergePages: true });
      })(),
      PDF_READ_MS
    );
    if (textPath && text.trim()) {
      writeFileSync(textPath, text);
    }
    return {
      pages: totalPages,
      text,
      ...(textPath && text.trim() ? { textPath } : {}),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
};

interface Download {
  bytes: number;
  /** Settles once the file is in place (or failed). */
  done: Promise<void>;
  finish: () => void;
  guid: string;
  name: string;
  path: string;
  pdf?: PdfReport;
  /** What the agent was last told. */
  reported: "nothing" | "started" | "final";
  state: "downloading" | "done" | "failed";
  url: string;
}

export interface DownloadBegin {
  guid: string;
  suggestedFilename?: string;
  url?: string;
}

export interface DownloadProgress {
  guid: string;
  receivedBytes?: number;
  state?: string;
}

export class BrowserDownloads {
  /** Where agents find their downloads. */
  readonly dir: string;
  private readonly log: (message: string) => void;
  private readonly downloads = new Map<string, Download>();
  /** Final paths promised to downloads still under way. */
  private readonly reserved = new Set<string>();

  constructor(options: { dir: string; log: (message: string) => void }) {
    this.dir = options.dir;
    this.log = options.log;
  }

  /** An agent tab's `Page.downloadWillBegin`. */
  begin(event: DownloadBegin): void {
    if (this.downloads.has(event.guid)) {
      return;
    }
    const fallback = safeFileName(
      new URL(event.url ?? "http://x/download").pathname.split("/").at(-1) ??
        "",
      "download"
    );
    mkdirSync(this.dir, { recursive: true });
    const name = freeName(
      this.dir,
      safeFileName(event.suggestedFilename ?? "", fallback),
      this.reserved
    );
    const path = join(this.dir, name);
    this.reserved.add(path);
    let finish: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.downloads.set(event.guid, {
      bytes: 0,
      done,
      finish,
      guid: event.guid,
      name,
      path,
      reported: "nothing",
      state: "downloading",
      url: event.url ?? "",
    });
    this.log(`browser: an agent is downloading ${name}`);
    this.forget();
  }

  /** `Page.downloadProgress`: its size, or that it was cancelled. */
  progress(event: DownloadProgress): void {
    const download = this.downloads.get(event.guid);
    if (download?.state !== "downloading") {
      return;
    }
    download.bytes = event.receivedBytes ?? download.bytes;
    if (event.state === "canceled") {
      download.state = "failed";
      this.reserved.delete(download.path);
      download.finish();
    }
  }

  /**
   * Chrome saved it at `from`: copied under its own name (a PDF's text
   * read). True when the copy is here (Chrome's may go).
   */
  async saved(guid: string, from: string): Promise<boolean> {
    const download = this.downloads.get(guid);
    if (download?.state !== "downloading") {
      return false;
    }
    try {
      copyFileSync(from, download.path);
      if (startsWithPdf(download.path)) {
        download.pdf = await readPdf(
          new Uint8Array(readFileSync(download.path)),
          `${download.path}.txt`
        );
      }
      download.state = "done";
      this.log(`browser: downloaded ${download.path}`);
      return true;
    } catch (error) {
      this.log(
        `browser: couldn't keep ${download.name}: ${error instanceof Error ? error.message : String(error)}`
      );
      download.state = "failed";
      return false;
    } finally {
      this.reserved.delete(download.path);
      download.finish();
    }
  }

  /** Waits for the agents' downloads under way, up to `ms`. */
  async settle(ms: number): Promise<void> {
    const going = [...this.downloads.values()].filter(
      (item) => item.state === "downloading"
    );
    if (going.length === 0) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(going.map((item) => item.done)),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
    clearTimeout(timer);
  }

  /** Whether `take` has something for the agents. */
  hasNews(): boolean {
    return [...this.downloads.values()].some((item) =>
      item.state === "downloading"
        ? item.reported === "nothing"
        : item.reported !== "final"
    );
  }

  /** What the agents weren't told yet: new downloads, and ones that ended. */
  take(): DownloadReport[] {
    const reports: DownloadReport[] = [];
    for (const item of this.downloads.values()) {
      const final = item.state !== "downloading";
      const tell = final
        ? item.reported !== "final"
        : item.reported === "nothing";
      if (!tell) {
        continue;
      }
      item.reported = final ? "final" : "started";
      reports.push({
        bytes: item.bytes,
        name: item.name,
        path: item.path,
        state: item.state,
        url: item.url,
        ...(item.pdf ? { pdf: item.pdf } : {}),
      });
    }
    return reports;
  }

  /** Drops the oldest finished downloads past `MAX_DOWNLOADS`. */
  private forget(): void {
    for (const [guid, item] of this.downloads) {
      if (this.downloads.size <= MAX_DOWNLOADS) {
        return;
      }
      if (item.state !== "downloading") {
        this.downloads.delete(guid);
      }
    }
  }
}
