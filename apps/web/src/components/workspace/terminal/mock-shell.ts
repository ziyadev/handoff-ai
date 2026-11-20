import type { PromptInfo } from "#/components/workspace/terminal/ansi.ts";
import {
  CLEAR_SCREEN,
  CRLF,
  colorizeLine,
  ERASE_BELOW,
  formatPrompt,
  visibleLength,
} from "#/components/workspace/terminal/ansi.ts";
import type { CommandResult } from "#/components/workspace/terminal/shell-commands.ts";
import {
  commonPrefix,
  completionsFor,
  formatColumns,
  runCommand,
} from "#/components/workspace/terminal/shell-commands.ts";
import type { TerminalTransport } from "#/components/workspace/terminal/transport.ts";
import {
  createEmitter,
  createStarter,
} from "#/components/workspace/terminal/transport.ts";
import type { WorkspaceData } from "#/lib/mock-workspace.ts";

// MOCK: an interactive fake shell running in the browser, behind the same
// `TerminalTransport` a real PTY would use. It owns line editing (the browser
// side of a real setup leaves that to the remote shell): insert, Backspace,
// Delete, ←/→, Home/End, Ctrl+A/E/U, ↑/↓ history, Tab completion, Ctrl+C
// (cancels a streaming command), Ctrl+L. Commands live in shell-commands.ts.

const ESC = String.fromCodePoint(0x1b);
/** One key: a CSI / SS3 escape sequence, a lone ESC, or a single character. */
const KEY_TOKEN = new RegExp(
  `${ESC}\\[[\\d;]*[A-Za-z~]|${ESC}O[A-Za-z]|${ESC}|[\\s\\S]`,
  "gu"
);

const CTRL_A = "\u0001";
const CTRL_C = "\u0003";
const CTRL_E = "\u0005";
const CTRL_L = "\u000C";
const CTRL_U = "\u0015";
const BACKSPACE = "\u007F";
const BELL = "\u0007";
const FIRST_PRINTABLE = 32;
/** ±share of jitter on streamed line delays, so output doesn't tick like a metronome. */
const JITTER = 0.4;

const jitter = (ms: number) => ms * (1 - JITTER + Math.random() * JITTER * 2);

const isPrintable = (key: string) =>
  key.length === 1 &&
  (key.codePointAt(0) ?? 0) >= FIRST_PRINTABLE &&
  key !== BACKSPACE;

type ShellStatus = "new" | "live" | "disposed";

export interface MockShellOptions {
  /** Dimmed lines printed before the first prompt. */
  banner?: string[];
  data: WorkspaceData;
  prompt: PromptInfo;
}

export class MockTransport implements TerminalTransport {
  readonly #output = createEmitter<string>();
  readonly #options: MockShellOptions;
  #cols = 80;
  #status: ShellStatus = "new";
  /** The prompt as drawn for the current line (kept stable while editing). */
  #prompt = "";
  #line = "";
  /** Caret position in `#line`, in characters. */
  #caret = 0;
  /** Row of the terminal cursor, relative to the row the prompt starts on. */
  #cursorRow = 0;
  readonly #history: string[] = [];
  /** Index into `#history` while walking it with ↑/↓; `length` = the draft. */
  #historyIndex = 0;
  #draft = "";
  #cancelJob: (() => void) | undefined;
  // Boots on the first resize so the banner and prompt fit the real width.
  readonly #starter = createStarter(() => this.#boot());

  constructor(options: MockShellOptions) {
    this.#options = options;
  }

  onData(listener: (data: string) => void) {
    const off = this.#output.on(listener);
    if (this.#status === "new") {
      this.#status = "live";
      this.#starter.arm();
    }
    return off;
  }

  write(data: string) {
    if (this.#status === "disposed") {
      return;
    }
    if (this.#cancelJob) {
      // A command is streaming: only Ctrl+C gets through (no type-ahead).
      if (data.includes(CTRL_C)) {
        this.#cancelJob();
      }
      return;
    }
    for (const [key] of data.matchAll(KEY_TOKEN)) {
      if (this.#cancelJob) {
        return;
      }
      this.#handleKey(key);
    }
  }

  resize(cols: number, _rows: number) {
    this.#cols = Math.max(1, cols);
    this.#starter.sized();
    // xterm reflows the wrapped input line; re-derive where the cursor sits.
    this.#cursorRow = Math.floor(
      (visibleLength(this.#prompt) + this.#caret) / this.#cols
    );
  }

  dispose() {
    this.#status = "disposed";
    this.#starter.cancel();
    this.#cancelJob?.();
    this.#output.clear();
  }

  // -------------------------------------------------------------------------

  #emit(data: string) {
    if (this.#status !== "disposed") {
      this.#output.emit(data);
    }
  }

  #boot() {
    const banner = this.#options.banner ?? [];
    this.#emit(banner.map((line) => `${line}${CRLF}`).join(""));
    this.#newPrompt();
  }

  #context() {
    return {
      cols: this.#cols,
      data: this.#options.data,
      history: this.#history,
      prompt: this.#options.prompt,
    };
  }

  #newPrompt() {
    this.#prompt = formatPrompt(this.#options.prompt, this.#cols);
    this.#line = "";
    this.#caret = 0;
    this.#cursorRow = 0;
    this.#historyIndex = this.#history.length;
    this.#draft = "";
    this.#emit(this.#prompt);
  }

  /** Redraws prompt + line in place (handles wrapping), then places the caret. */
  #render() {
    const up = this.#cursorRow > 0 ? `${ESC}[${this.#cursorRow}A` : "";
    let out = `\r${up}${ERASE_BELOW}${this.#prompt}${this.#line}`;
    const promptWidth = visibleLength(this.#prompt);
    const end = promptWidth + this.#line.length;
    // At an exact multiple of the width the cursor waits on the last column.
    const endRow =
      end > 0 && end % this.#cols === 0
        ? end / this.#cols - 1
        : Math.floor(end / this.#cols);
    const target = promptWidth + this.#caret;
    if (target < end) {
      const row = Math.floor(target / this.#cols);
      const lift = endRow - row;
      out += `${lift > 0 ? `${ESC}[${lift}A` : ""}${ESC}[${(target % this.#cols) + 1}G`;
      this.#cursorRow = row;
    } else {
      this.#cursorRow = endRow;
    }
    this.#emit(out);
  }

  #setLine(line: string, caret = line.length) {
    this.#line = line;
    this.#caret = caret;
    this.#render();
  }

  #handleKey(key: string) {
    const actions: Record<string, () => void> = {
      "\r": () => this.#submit(),
      [BACKSPACE]: () => this.#backspace(),
      "\b": () => this.#backspace(),
      [`${ESC}[3~`]: () => this.#deleteForward(),
      [CTRL_C]: () => this.#interrupt(),
      [CTRL_L]: () => {
        this.#emit(CLEAR_SCREEN);
        this.#cursorRow = 0;
        this.#render();
      },
      [CTRL_U]: () => this.#setLine(this.#line.slice(this.#caret), 0),
      [CTRL_A]: () => this.#moveCaret(0),
      [CTRL_E]: () => this.#moveCaret(this.#line.length),
      [`${ESC}[H`]: () => this.#moveCaret(0),
      [`${ESC}[1~`]: () => this.#moveCaret(0),
      [`${ESC}[F`]: () => this.#moveCaret(this.#line.length),
      [`${ESC}[4~`]: () => this.#moveCaret(this.#line.length),
      [`${ESC}[D`]: () => this.#moveCaret(this.#caret - 1),
      [`${ESC}OD`]: () => this.#moveCaret(this.#caret - 1),
      [`${ESC}[C`]: () => this.#moveCaret(this.#caret + 1),
      [`${ESC}OC`]: () => this.#moveCaret(this.#caret + 1),
      [`${ESC}[A`]: () => this.#walkHistory(-1),
      [`${ESC}OA`]: () => this.#walkHistory(-1),
      [`${ESC}[B`]: () => this.#walkHistory(1),
      [`${ESC}OB`]: () => this.#walkHistory(1),
      "\t": () => this.#complete(),
    };
    const action = actions[key];
    if (action) {
      action();
      return;
    }
    if (isPrintable(key)) {
      this.#setLine(
        `${this.#line.slice(0, this.#caret)}${key}${this.#line.slice(this.#caret)}`,
        this.#caret + 1
      );
    }
  }

  #moveCaret(caret: number) {
    const next = Math.min(this.#line.length, Math.max(0, caret));
    if (next !== this.#caret) {
      this.#caret = next;
      this.#render();
    }
  }

  #backspace() {
    if (this.#caret === 0) {
      return;
    }
    this.#setLine(
      `${this.#line.slice(0, this.#caret - 1)}${this.#line.slice(this.#caret)}`,
      this.#caret - 1
    );
  }

  #deleteForward() {
    if (this.#caret < this.#line.length) {
      this.#setLine(
        `${this.#line.slice(0, this.#caret)}${this.#line.slice(this.#caret + 1)}`,
        this.#caret
      );
    }
  }

  #interrupt() {
    this.#caret = this.#line.length;
    this.#render();
    this.#emit(`^C${CRLF}`);
    this.#newPrompt();
  }

  #walkHistory(step: number) {
    const next = this.#historyIndex + step;
    if (next < 0 || next > this.#history.length) {
      return;
    }
    if (this.#historyIndex === this.#history.length) {
      this.#draft = this.#line;
    }
    this.#historyIndex = next;
    this.#setLine(this.#history[next] ?? this.#draft);
  }

  #complete() {
    if (this.#caret !== this.#line.length) {
      return;
    }
    const word = this.#line.split(" ").at(-1) ?? "";
    const head = this.#line.slice(0, this.#line.length - word.length);
    const matches = completionsFor(this.#line, this.#options);
    const [only] = matches;
    if (matches.length === 1 && only !== undefined) {
      // Directories keep completing; files and commands get a space.
      this.#setLine(`${head}${only}${only.endsWith("/") ? "" : " "}`);
      return;
    }
    const shared = commonPrefix(matches);
    if (shared.length > word.length) {
      this.#setLine(`${head}${shared}`);
      return;
    }
    if (matches.length === 0) {
      this.#emit(BELL);
      return;
    }
    // Ambiguous: list the options under the line, then redraw it.
    const names = matches.map(
      (match) => match.split("/").filter(Boolean).at(-1) ?? match
    );
    this.#caret = this.#line.length;
    this.#render();
    this.#emit(`${CRLF}${formatColumns(names, this.#cols).join(CRLF)}${CRLF}`);
    this.#cursorRow = 0;
    this.#render();
  }

  #submit() {
    const line = this.#line;
    this.#caret = line.length;
    this.#render();
    this.#emit(CRLF);
    const command = line.trim();
    if (command && this.#history.at(-1) !== command) {
      this.#history.push(command);
    }
    this.#run(runCommand(command, this.#context()));
  }

  #run(result: CommandResult) {
    if (result.kind === "clear") {
      this.#emit(CLEAR_SCREEN);
      this.#newPrompt();
      return;
    }
    if (result.kind === "print") {
      this.#emit(result.lines.map((line) => `${line}${CRLF}`).join(""));
      this.#newPrompt();
      return;
    }
    this.#stream(result.lines, result.firstDelayMs, result.lineDelayMs);
  }

  /** Prints `lines` one by one; Ctrl+C stops it like SIGINT would. */
  #stream(lines: string[], firstDelayMs: number, lineDelayMs: number) {
    let index = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer);
      this.#cancelJob = undefined;
    };
    const tick = () => {
      const line = lines[index];
      if (line === undefined) {
        finish();
        this.#newPrompt();
        return;
      }
      this.#emit(`${colorizeLine(line)}${CRLF}`);
      index += 1;
      timer = setTimeout(
        tick,
        line === "" ? lineDelayMs / 3 : jitter(lineDelayMs)
      );
    };
    this.#cancelJob = () => {
      finish();
      this.#emit(`^C${CRLF}`);
      this.#newPrompt();
    };
    timer = setTimeout(tick, firstDelayMs);
  }
}
