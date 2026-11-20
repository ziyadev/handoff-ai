// The seam between the terminal UI (xterm.js) and whatever runs the shell.
// The UI only ever talks to a `TerminalTransport`: it renders what `onData`
// emits and forwards keystrokes with `write`. Today every shell is a mock
// (mock-shell.ts, agent-replay.ts) running in the browser.
//
// A real transport plugs in behind the same four methods:
// - Cloudflare Sandbox: `SandboxAddon` from `@cloudflare/sandbox/xterm` opens
//   a PTY in the session's sandbox over a WebSocket; wrap its socket so
//   `onData` forwards PTY output, `write` sends input frames and `resize`
//   sends the resize control message.
// - Any WebSocket PTY (node-pty, ttyd, a tmux bridge): `onData` ← socket
//   `message`, `write` → `socket.send`, `resize` → a `{ cols, rows }` control
//   frame, `dispose` → `socket.close()`.
// Scrollback for a late joiner (someone opening the tab mid-session) is the
// backend's job there (tmux / the sandbox replays its buffer); the mock keeps
// it in terminal-store.ts.

/** A bidirectional byte stream to a shell, sized in character cells. */
export interface TerminalTransport {
  /** Releases the connection: timers, sockets. The transport is unusable after. */
  dispose: () => void;
  /** Output from the shell (UTF-8 text with ANSI sequences). Returns an unsubscribe. */
  onData: (listener: (data: string) => void) => () => void;
  /** Tells the shell the visible grid changed (PTY `TIOCSWINSZ`). */
  resize: (cols: number, rows: number) => void;
  /** Input to the shell: keystrokes and pastes, exactly as xterm emits them. */
  write: (data: string) => void;
}

/** Fan-out helper for transports: a tiny typed event emitter. */
export const createEmitter = <T>() => {
  const listeners = new Set<(value: T) => void>();
  return {
    emit: (value: T) => {
      for (const listener of listeners) {
        listener(value);
      }
    },
    on: (listener: (value: T) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear: () => listeners.clear(),
  };
};

/** Without a view to size the shell, start anyway after this long. */
const START_FALLBACK_MS = 400;

/**
 * Runs `start` once: on the first `resize` (so the first prompt is laid out
 * for the real width) or after a short fallback when no view reports a size.
 */
export const createStarter = (start: () => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  const run = () => {
    clearTimeout(timer);
    if (!started) {
      started = true;
      start();
    }
  };
  return {
    arm: () => {
      timer = setTimeout(run, START_FALLBACK_MS);
    },
    cancel: () => clearTimeout(timer),
    sized: run,
  };
};
