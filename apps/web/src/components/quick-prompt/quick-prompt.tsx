import { BubbleChatIcon, Loading03Icon } from "@hugeicons/core-free-icons";
import { defaultFilter } from "cmdk";
import type { KeyboardEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PaletteItem } from "#/components/command-palette.tsx";
import {
  PaletteItemHint,
  PaletteItemIcon,
  PaletteItemLabel,
  THREAD_ITEM_PREFIX,
  usePaletteGroups,
} from "#/components/command-palette.tsx";
import {
  Command,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "#/components/ui/command.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { useStartChat } from "#/lib/quick-chat.ts";
import type { QuickAction } from "#/lib/quick-prompt.ts";
import {
  askPlacement,
  bestScore,
  dispatchQuickAction,
  rankGroups,
} from "#/lib/quick-prompt.ts";
import { threadParam } from "#/lib/threads.ts";

const ASK_VALUE = "__ask-handoff__";
const IS_MAC =
  typeof navigator !== "undefined" && /Mac/u.test(navigator.userAgent);

const isPreMatched = (id: string) => id.startsWith(THREAD_ITEM_PREFIX);

/** What picking a palette entry does, run by the main window. */
const actionFor = (item: PaletteItem): QuickAction => {
  if (isPreMatched(item.id) && item.meta) {
    return { kind: "navigate", path: `/threads/${threadParam(item.meta)}` };
  }
  return { kind: "command", id: item.id };
};

// The palette's own actions only run in the main window (by id), so these
// are never called here.
const noop = () => undefined;

interface AskItemProps {
  onSelect: () => void;
  sending: boolean;
  text: string;
}

const AskItem = ({ onSelect, sending, text }: AskItemProps) => (
  <CommandGroup heading="Ask Handoff">
    <CommandItem onSelect={onSelect} value={ASK_VALUE}>
      {sending ? (
        <Icon className="animate-spin" icon={Loading03Icon} />
      ) : (
        <Icon icon={BubbleChatIcon} />
      )}
      <span className="truncate">
        <span className="text-fg-2">Ask Handoff:</span> {text.trim()}
      </span>
      <CommandShortcut>
        <Kbd>{IS_MAC ? "⌘" : "Ctrl"}</Kbd>
        <Kbd>↵</Kbd>
      </CommandShortcut>
    </CommandItem>
  </CommandGroup>
);

/**
 * The quick prompt's palette (DESIGN.md 5.14 without the dialog): the app's
 * commands, plus "Ask Handoff: <text>", which starts a new chat with the
 * orchestrator and opens it in the main window.
 */
export const QuickPrompt = () => {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const startChat = useStartChat();
  const groups = usePaletteGroups({
    onNewThread: noop,
    onOpenShortcuts: noop,
    text,
  });
  const ranked = useMemo(
    () =>
      rankGroups(groups, text, {
        score: defaultFilter,
        preMatched: isPreMatched,
      }),
    [groups, text]
  );
  const placement = askPlacement(text, bestScore(ranked, isPreMatched));

  // quick.rs calls this each time the window shows: start empty, caret in.
  useEffect(() => {
    const reset = () => {
      setText("");
      setError(undefined);
      inputRef.current?.focus();
    };
    window.__handoffQuickShow = reset;
    inputRef.current?.focus();
    return () => {
      window.__handoffQuickShow = undefined;
    };
  }, []);

  const run = useCallback(async (action: QuickAction) => {
    try {
      await dispatchQuickAction(action);
      setText("");
    } catch {
      setError("Handoff couldn't open that. Try again from the app.");
    }
  }, []);

  const select = useCallback(
    (item: PaletteItem) => () => run(actionFor(item)),
    [run]
  );

  const ask = useCallback(async () => {
    const message = text.trim();
    if (!message || sending) {
      return;
    }
    setSending(true);
    setError(undefined);
    try {
      const path = await startChat(message);
      await run({ kind: "navigate", path });
    } catch {
      setError("Couldn't start the chat. Your text is still here.");
    } finally {
      setSending(false);
    }
  }, [run, sending, startChat, text]);

  const onKeyDown = (event: KeyboardEvent) => {
    const mod = IS_MAC ? event.metaKey : event.ctrlKey;
    if (event.key === "Enter" && mod) {
      event.preventDefault();
      event.stopPropagation();
      ask();
    }
  };

  const askEntry =
    placement === "none" ? null : (
      <AskItem onSelect={ask} sending={sending} text={text} />
    );

  return (
    <Command
      className="rounded-2xl"
      label="Ask Handoff or run a command"
      loop
      onKeyDown={onKeyDown}
      shouldFilter={false}
    >
      <CommandInput
        disabled={sending}
        onValueChange={setText}
        placeholder="Ask Handoff or run a command…"
        ref={inputRef}
        value={text}
      />
      <CommandList>
        {placement === "first" ? askEntry : null}
        {ranked.map((group) => (
          <CommandGroup heading={group.heading} key={group.id}>
            {group.items.map(({ item }) => (
              <CommandItem
                key={item.id}
                onSelect={select(item)}
                value={item.id}
              >
                <PaletteItemIcon item={item} />
                <PaletteItemLabel item={item} />
                <PaletteItemHint item={item} />
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {placement === "last" ? askEntry : null}
      </CommandList>
      <CommandFooter>
        {error ? (
          <span className="text-destructive" role="alert">
            {error}
          </span>
        ) : (
          <>
            <span>↑↓ navigate</span>
            <span>↵ select</span>
            <span>{IS_MAC ? "⌘↵" : "Ctrl+↵"} ask Handoff</span>
            <span>Esc close</span>
          </>
        )}
      </CommandFooter>
    </Command>
  );
};
