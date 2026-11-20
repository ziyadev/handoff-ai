import type { PromptInfo } from "#/components/workspace/terminal/ansi.ts";
import {
  CRLF,
  colorizeLine,
  formatPrompt,
} from "#/components/workspace/terminal/ansi.ts";
import type { TerminalTransport } from "#/components/workspace/terminal/transport.ts";
import {
  createEmitter,
  createStarter,
} from "#/components/workspace/terminal/transport.ts";
import type { TerminalStep } from "#/lib/mock-workspace.ts";

// MOCK: the agent's shell, read-only for every human. In production it is the
// agent's PTY stream fanned out to viewers with input dropped; here it types
// the agent's `TerminalScript` (lib/mock-workspace.ts) and streams its output,
// pausing while a human drives.

/** What the person or agent at the keyboard is doing right now. */
export type ShellActivity = "typing" | "running" | "idle";

export const TYPE_MS = 48;
export const THINK_MS = 650;
const ENTER_MS = 260;
const FIRST_LINE_MS = 280;
const LINE_MS = 40;
export const BETWEEN_COMMANDS_MS = 900;
const RESUME_MS = 400;

/** ±40% so typing and output don't tick like a metronome. */
export const humanize = (ms: number) => ms * (0.6 + Math.random() * 0.8);

/** `write` of a read-only transport: viewers watch but never type. */
export const ignoreInput = (_data: string) => {
  // Input is dropped on purpose.
};

type Phase = "prompt" | "type" | "enter" | "output" | "done";

/** Replays an agent's terminal script; `write` is ignored (read-only). */
export class AgentReplayTransport implements TerminalTransport {
  readonly #output = createEmitter<string>();
  readonly #activity = createEmitter<ShellActivity>();
  readonly #prompt: PromptInfo;
  readonly #steps: TerminalStep[];
  #cols = 80;
  #phase: Phase = "prompt";
  #step = 0;
  #index = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #state: "new" | "playing" | "paused" | "disposed" = "new";
  readonly #live: boolean;
  activity: ShellActivity = "idle";
  readonly #starter = createStarter(() =>
    this.#live ? this.#tick() : this.#printAll()
  );

  /** `live: false` prints the whole script at once (the session already ran it). */
  constructor(options: {
    live: boolean;
    prompt: PromptInfo;
    steps: TerminalStep[];
  }) {
    this.#prompt = options.prompt;
    this.#steps = options.steps;
    this.#live = options.live;
  }

  onData(listener: (data: string) => void) {
    const off = this.#output.on(listener);
    if (this.#state === "new") {
      this.#state = "playing";
      this.#starter.arm();
    }
    return off;
  }

  onActivity(listener: (activity: ShellActivity) => void) {
    return this.#activity.on(listener);
  }

  readonly write = ignoreInput;

  resize(cols: number) {
    this.#cols = Math.max(1, cols);
    this.#starter.sized();
  }

  /** Pauses mid-script while a human drives; resumes where it stopped. */
  setPaused(paused: boolean) {
    if (paused && this.#state === "playing") {
      this.#state = "paused";
      clearTimeout(this.#timer);
      this.#setActivity("idle");
    } else if (!paused && this.#state === "paused") {
      this.#state = "playing";
      if (this.#phase !== "done") {
        this.#schedule(RESUME_MS);
      }
    }
  }

  dispose() {
    this.#state = "disposed";
    this.#starter.cancel();
    clearTimeout(this.#timer);
    this.#output.clear();
    this.#activity.clear();
  }

  // -------------------------------------------------------------------------

  #setActivity(activity: ShellActivity) {
    if (activity !== this.activity) {
      this.activity = activity;
      this.#activity.emit(activity);
    }
  }

  #schedule(ms: number) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#tick(), ms);
  }

  #promptText() {
    return formatPrompt(this.#prompt, this.#cols);
  }

  #printAll() {
    const parts = this.#steps.map(
      (step) =>
        `${this.#promptText()}${step.command}${CRLF}${step.output.map((line) => `${colorizeLine(line)}${CRLF}`).join("")}`
    );
    this.#output.emit(`${parts.join("")}${this.#promptText()}`);
    this.#phase = "done";
  }

  #tick() {
    if (this.#state !== "playing") {
      return;
    }
    const step = this.#steps[this.#step];
    if (!step) {
      this.#phase = "done";
      this.#setActivity("idle");
      return;
    }
    const handlers: Record<Phase, () => void> = {
      prompt: () => {
        this.#output.emit(this.#promptText());
        this.#phase = "type";
        this.#index = 0;
        this.#setActivity("typing");
        this.#schedule(THINK_MS);
      },
      type: () => {
        this.#output.emit(step.command.charAt(this.#index));
        this.#index += 1;
        if (this.#index >= step.command.length) {
          this.#phase = "enter";
          this.#schedule(ENTER_MS);
        } else {
          this.#schedule(humanize(TYPE_MS));
        }
      },
      enter: () => {
        this.#output.emit(CRLF);
        this.#phase = "output";
        this.#index = 0;
        this.#setActivity("running");
        this.#schedule(FIRST_LINE_MS);
      },
      output: () => {
        const line = step.output[this.#index];
        if (line === undefined) {
          this.#step += 1;
          this.#phase = "prompt";
          this.#setActivity(this.#steps[this.#step] ? "typing" : "idle");
          if (this.#steps[this.#step]) {
            this.#schedule(step.pauseMs ?? BETWEEN_COMMANDS_MS);
          } else {
            this.#output.emit(this.#promptText());
            this.#phase = "done";
          }
          return;
        }
        this.#output.emit(`${colorizeLine(line)}${CRLF}`);
        this.#index += 1;
        this.#schedule(humanize(step.lineDelayMs ?? LINE_MS));
      },
      done: () => this.#setActivity("idle"),
    };
    handlers[this.#phase]();
  }
}
