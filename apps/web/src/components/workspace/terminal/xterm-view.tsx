import type { ITerminalOptions, Terminal } from "@xterm/xterm";
import { cn } from "cn";
import type { Ref } from "react";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  shellBuffer,
  shellTransport,
  subscribeShell,
} from "#/components/workspace/terminal/terminal-store.ts";
import {
  APPEARANCE_ATTRIBUTES,
  resolveTerminalTheme,
} from "#/components/workspace/terminal/xterm-theme.ts";

// One xterm.js instance bound to one shell in terminal-store.ts. xterm is
// browser-only, so it (and its CSS) is imported inside the effect: nothing
// runs during SSR and the Terminal tab is its own chunk. On mount the view
// replays the shell's buffer, then follows live output; keystrokes go to the
// shell's transport only while `interactive`.

export interface TerminalViewHandle {
  focus: () => void;
  /** Sends keys to the shell as if typed (mobile key row). */
  input: (data: string) => void;
  /** The selection, or the whole buffer when nothing is selected. */
  text: () => string;
}

interface XtermViewProps {
  interactive: boolean;
  /** Accessible name of the terminal's input, e.g. "Dana's shell". */
  label: string;
  /** Rewrites typed data before it reaches the shell (mobile sticky Ctrl). */
  mapInput?: (data: string) => string;
  ref?: Ref<TerminalViewHandle>;
  shellId: string;
}

const FONT_SIZE = 12.5;
const FONT_SIZE_NARROW = 12;
const NARROW_WIDTH = 640;
const LINE_HEIGHT = 1.35;
const SCROLLBACK = 5000;
const LETTER = /^Key[A-Z]$/u;

const optionsFor = (interactive: boolean): ITerminalOptions => ({
  cursorBlink: interactive,
  cursorStyle: "bar",
  cursorWidth: 2,
  // Read-only shells keep a quiet caret where the typing happens.
  cursorInactiveStyle: interactive ? "outline" : "bar",
  disableStdin: !interactive,
});

/**
 * Ctrl+letter belongs to the shell (Ctrl+C, Ctrl+L, Ctrl+K…), so keep it from
 * the app's window shortcuts while a live terminal has focus. ⌘ chords and
 * Ctrl/⌘+1–4 (tab switching) still reach the app.
 */
const keepFromApp = (event: KeyboardEvent) =>
  event.ctrlKey && !event.metaKey && LETTER.test(event.code);

/** Copy (with a selection) and paste go to the browser, not the shell. */
const isClipboardChord = (event: KeyboardEvent, term: Terminal) => {
  const mod = event.ctrlKey || event.metaKey;
  if (!mod || event.type !== "keydown") {
    return false;
  }
  const key = event.key.toLowerCase();
  return key === "v" || (key === "c" && term.hasSelection());
};

const bufferText = (term: Terminal) => {
  const { active } = term.buffer;
  const lines: string[] = [];
  for (let index = 0; index < active.length; index += 1) {
    lines.push(active.getLine(index)?.translateToString(true) ?? "");
  }
  while (lines.length > 0 && lines.at(-1) === "") {
    lines.pop();
  }
  return lines.join("\n");
};

export const XtermView = ({
  interactive,
  label,
  mapInput,
  ref,
  shellId,
}: XtermViewProps) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const interactiveRef = useRef(interactive);
  const mapInputRef = useRef(mapInput);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    interactiveRef.current = interactive;
    mapInputRef.current = mapInput;
  });

  useImperativeHandle(
    ref,
    () => ({
      focus: () => termRef.current?.focus(),
      input: (data) => {
        if (interactiveRef.current) {
          shellTransport(shellId)?.write(data);
        }
      },
      text: () => {
        const term = termRef.current;
        if (!term) {
          return "";
        }
        return term.hasSelection() ? term.getSelection() : bufferText(term);
      },
    }),
    [shellId]
  );

  // Create the terminal once per shell; everything it needs is read from refs.
  useEffect(() => {
    const host = hostRef.current;
    const transport = shellTransport(shellId);
    if (!(host && transport)) {
      return;
    }
    let disposed = false;
    const cleanups: (() => void)[] = [];

    const setup = async () => {
      const [{ Terminal: XTerm }, { FitAddon }, { WebLinksAddon }] =
        await Promise.all([
          import("@xterm/xterm"),
          import("@xterm/addon-fit"),
          import("@xterm/addon-web-links"),
          import("@xterm/xterm/css/xterm.css"),
        ]);
      // Measure cells with the real mono face, not its fallback.
      await document.fonts.ready.catch(() => undefined);
      if (disposed) {
        return;
      }
      const narrow = window.innerWidth < NARROW_WIDTH;
      const term = new XTerm({
        ...optionsFor(interactiveRef.current),
        allowTransparency: false,
        fontFamily: getComputedStyle(host).fontFamily,
        fontSize: narrow ? FONT_SIZE_NARROW : FONT_SIZE,
        lineHeight: LINE_HEIGHT,
        macOptionIsMeta: true,
        scrollback: SCROLLBACK,
        theme: resolveTerminalTheme(host),
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.loadAddon(
        new WebLinksAddon((_event, uri) => {
          window.open(uri, "_blank", "noopener,noreferrer");
        })
      );
      term.attachCustomKeyEventHandler(
        (event) => !isClipboardChord(event, term)
      );
      term.open(host);
      term.textarea?.setAttribute("aria-label", label);
      termRef.current = term;

      const resize = () => {
        if (!host.isConnected || host.clientWidth === 0) {
          return;
        }
        fit.fit();
        transport.resize(term.cols, term.rows);
      };
      resize();
      term.write(shellBuffer(shellId));
      cleanups.push(subscribeShell(shellId, (data) => term.write(data)));

      const input = term.onData((data) => {
        if (interactiveRef.current) {
          transport.write(mapInputRef.current?.(data) ?? data);
        }
      });
      cleanups.push(() => input.dispose());

      let frame = 0;
      const observer = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(resize);
      });
      observer.observe(host);
      cleanups.push(() => {
        cancelAnimationFrame(frame);
        observer.disconnect();
      });

      // Light/dark, theme preset, accent or font changed: re-read the tokens.
      const restyle = () => {
        term.options.theme = resolveTerminalTheme(host);
        const { fontFamily } = getComputedStyle(host);
        if (term.options.fontFamily !== fontFamily) {
          term.options.fontFamily = fontFamily;
        }
        resize();
      };
      const appearance = new MutationObserver(() => {
        requestAnimationFrame(restyle);
      });
      appearance.observe(document.documentElement, {
        attributes: true,
        attributeFilter: APPEARANCE_ATTRIBUTES,
      });
      document.fonts.addEventListener("loadingdone", restyle);
      cleanups.push(() => {
        appearance.disconnect();
        document.fonts.removeEventListener("loadingdone", restyle);
      });

      const stopShortcuts = (event: KeyboardEvent) => {
        if (interactiveRef.current && keepFromApp(event)) {
          event.stopPropagation();
        }
      };
      host.addEventListener("keydown", stopShortcuts);
      cleanups.push(() => host.removeEventListener("keydown", stopShortcuts));

      cleanups.push(() => term.dispose());
      setReady(true);
      if (interactiveRef.current) {
        term.focus();
      }
    };

    setup().catch(() => {
      // xterm failed to load (offline chunk); the empty well stays.
    });

    return () => {
      disposed = true;
      termRef.current = null;
      for (const cleanup of cleanups.reverse()) {
        cleanup();
      }
    };
  }, [label, shellId]);

  // Ownership changed (took over / handed back): toggle input in place.
  useEffect(() => {
    const term = termRef.current;
    if (term) {
      term.options = optionsFor(interactive);
      if (interactive) {
        term.focus();
      } else {
        term.blur();
      }
    }
  }, [interactive]);

  return (
    <div
      className={cn(
        "bg-sunken min-h-0 flex-1 overflow-hidden py-2 pl-3 font-mono transition-opacity duration-150",
        ready ? "opacity-100" : "opacity-0"
      )}
      ref={hostRef}
    />
  );
};
