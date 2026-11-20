import type { ShellActivity } from "#/components/workspace/terminal/agent-replay.ts";
import {
  BETWEEN_COMMANDS_MS,
  humanize,
  ignoreInput,
  THINK_MS,
  TYPE_MS,
} from "#/components/workspace/terminal/agent-replay.ts";
import type { PromptInfo } from "#/components/workspace/terminal/ansi.ts";
import { MockTransport } from "#/components/workspace/terminal/mock-shell.ts";
import type { TerminalTransport } from "#/components/workspace/terminal/transport.ts";
import { createEmitter } from "#/components/workspace/terminal/transport.ts";
import type { WorkspaceData } from "#/lib/mock-workspace.ts";

// MOCK: a teammate's shell while they drive, read-only for everyone else. In
// production it is the driver's PTY stream fanned out to viewers with input
// dropped; here it is a `MockTransport` with a short scripted typist.

/** Commands a teammate types in their own (read-only for us) shell. */
const TEAMMATE_SCRIPT = ["git status", "ls", "git log --oneline -3"];

/**
 * A teammate's shell while they drive: a `MockTransport` they type into
 * (mocked as a short script). Our keystrokes are dropped.
 */
export class TypistTransport implements TerminalTransport {
  readonly #shell: MockTransport;
  readonly #activity = createEmitter<ShellActivity>();
  readonly #script: string[];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #state: "new" | "playing" | "disposed" = "new";
  activity: ShellActivity = "idle";

  constructor(options: { data: WorkspaceData; prompt: PromptInfo }) {
    this.#shell = new MockTransport(options);
    this.#script = [...TEAMMATE_SCRIPT];
  }

  onData(listener: (data: string) => void) {
    const off = this.#shell.onData(listener);
    if (this.#state === "new") {
      this.#state = "playing";
      this.#typeNext(THINK_MS * 2);
    }
    return off;
  }

  onActivity(listener: (activity: ShellActivity) => void) {
    return this.#activity.on(listener);
  }

  readonly write = ignoreInput;

  resize(cols: number, rows: number) {
    this.#shell.resize(cols, rows);
  }

  dispose() {
    this.#state = "disposed";
    clearTimeout(this.#timer);
    this.#shell.dispose();
    this.#activity.clear();
  }

  #setActivity(activity: ShellActivity) {
    if (activity !== this.activity) {
      this.activity = activity;
      this.#activity.emit(activity);
    }
  }

  #typeNext(delay: number) {
    const command = this.#script.shift();
    if (command === undefined) {
      this.#setActivity("idle");
      return;
    }
    const keys = [...command, "\r"];
    const typeKey = () => {
      if (this.#state === "disposed") {
        return;
      }
      const key = keys.shift();
      if (key === undefined) {
        this.#setActivity("idle");
        this.#typeNext(BETWEEN_COMMANDS_MS * 2);
        return;
      }
      this.#setActivity("typing");
      this.#shell.write(key);
      this.#timer = setTimeout(typeKey, humanize(TYPE_MS * 1.6));
    };
    this.#timer = setTimeout(typeKey, delay);
  }
}
