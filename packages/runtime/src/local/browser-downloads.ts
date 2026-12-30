/**
 * Files the browser downloads (docs/browser.md "Downloads"). Playwright MCP
 * attached over CDP leaves downloads to the browser, which saves them in
 * the person's Downloads folder where no agent learns of them. The request
 * check's DevTools connection (browser-network.ts) therefore tells the
 * browser to save every download under Handoff's own folder
 * (`Browser.setDownloadBehavior`, as a file named by its id) and reports
 * each one here:
 *
 * - An agent's (it started in an agent's tab, or during an agent's call)
 *   is renamed to its own name in `<dataDir>/presented/browser/downloads`
 *   and its path given to the agent with its next answer; a PDF's text is
 *   read too (`readPdf`), into a `.txt` beside it.
 * - The person's (their own tab in the Handoff window) is moved on to
 *   their Downloads folder, where the browser would have put it.
 */
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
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
  agent: boolean;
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

/**
 * A name Chrome gives a download while it saves it (`allowAndName`): its id,
 * a UUID, with or without `.crdownload`, whatever the build.
 */
const CHROME_TEMP_NAME =
  /^(?<guid>[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.crdownload)?$/iu;

export class BrowserDownloads {
  /** Where the browser saves every download, and agents find theirs. */
  readonly dir: string;
  /** Where the person's own downloads go (their Downloads folder). */
  private readonly personDir: string;
  private readonly log: (message: string) => void;
  private readonly downloads = new Map<string, Download>();
  /** Final paths promised to downloads still under way. */
  private readonly reserved = new Set<string>();

  constructor(options: {
    dir: string;
    log: (message: string) => void;
    personDir: string;
  }) {
    this.dir = options.dir;
    this.personDir = options.personDir;
    this.log = options.log;
  }

  /** `Browser.setDownloadBehavior`'s parameters: every download here. */
  behavior(): Record<string, unknown> {
    mkdirSync(this.dir, { recursive: true });
    return {
      behavior: "allowAndName",
      downloadPath: this.dir,
      eventsEnabled: true,
    };
  }

  /** `Browser.downloadWillBegin`; `agent`: it started for an agent. */
  begin(event: DownloadBegin, agent: boolean): void {
    if (this.downloads.has(event.guid)) {
      return;
    }
    const dir = agent ? this.dir : this.personDir;
    const fallback = safeFileName(
      new URL(event.url ?? "http://x/download").pathname.split("/").at(-1) ??
        "",
      "download"
    );
    const name = freeName(
      dir,
      safeFileName(event.suggestedFilename ?? "", fallback),
      this.reserved
    );
    const path = join(dir, name);
    this.reserved.add(path);
    let finish: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.downloads.set(event.guid, {
      agent,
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
    this.log(
      `browser: downloading ${name} for ${agent ? "an agent" : "the person"}`
    );
    this.forget();
  }

  /** `Browser.downloadProgress`. */
  progress(event: DownloadProgress): void {
    const download = this.downloads.get(event.guid);
    if (download?.state !== "downloading") {
      return;
    }
    download.bytes = event.receivedBytes ?? download.bytes;
    if (event.state === "completed") {
      this.complete(download).catch((error: unknown) => {
        this.log(
          `browser: couldn't keep ${download.name}: ${error instanceof Error ? error.message : String(error)}`
        );
        download.state = "failed";
        this.reserved.delete(download.path);
        download.finish();
      });
    } else if (event.state === "canceled") {
      download.state = "failed";
      this.reserved.delete(download.path);
      rmSync(join(this.dir, download.guid), { force: true });
      this.sweep();
      download.finish();
    }
  }

  /** Puts a finished file under its own name (and reads a PDF's text). */
  private async complete(download: Download): Promise<void> {
    const saved = join(this.dir, download.guid);
    if (download.agent) {
      renameSync(saved, download.path);
      if (startsWithPdf(download.path)) {
        download.pdf = await readPdf(
          new Uint8Array(readFileSync(download.path)),
          `${download.path}.txt`
        );
      }
    } else {
      mkdirSync(this.personDir, { recursive: true });
      try {
        renameSync(saved, download.path);
      } catch {
        // Another disk: copy, then remove.
        copyFileSync(saved, download.path);
        rmSync(saved, { force: true });
      }
    }
    download.state = "done";
    this.reserved.delete(download.path);
    this.log(`browser: downloaded ${download.path}`);
    this.sweep();
    download.finish();
  }

  /**
   * Removes Chrome's temporary download files that no download in progress
   * owns: some builds leave one behind (a second copy, a partial file), and
   * the folder is the person's to read.
   */
  private sweep(): void {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return;
    }
    for (const name of names) {
      const guid = CHROME_TEMP_NAME.exec(name)?.groups?.guid;
      if (guid && this.downloads.get(guid)?.state !== "downloading") {
        rmSync(join(this.dir, name), { force: true });
      }
    }
  }

  /**
   * Keeps a file an agent's tab showed (a PDF in the viewer) with the
   * downloads, under a free name: its path.
   */
  keep(name: string, bytes: Uint8Array): string {
    mkdirSync(this.dir, { recursive: true });
    const path = join(
      this.dir,
      freeName(this.dir, safeFileName(name), this.reserved)
    );
    writeFileSync(path, bytes);
    this.sweep();
    return path;
  }

  /** Waits for the agents' downloads under way, up to `ms`. */
  async settle(ms: number): Promise<void> {
    const going = [...this.downloads.values()].filter(
      (item) => item.agent && item.state === "downloading"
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
    return [...this.downloads.values()].some(
      (item) =>
        item.agent &&
        (item.state === "downloading"
          ? item.reported === "nothing"
          : item.reported !== "final")
    );
  }

  /** What the agents weren't told yet: new downloads, and ones that ended. */
  take(): DownloadReport[] {
    this.sweep();
    const reports: DownloadReport[] = [];
    for (const item of this.downloads.values()) {
      const final = item.state !== "downloading";
      const tell =
        item.agent &&
        (final ? item.reported !== "final" : item.reported === "nothing");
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
