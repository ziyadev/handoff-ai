// Pure helpers for managing chats in the sidebar and the Archived page:
// multi-select by click, what the delete dialog says, toast lines.

/** How a click on a chat row was made. */
export interface RowClick {
  /** Shift: every row from the last one picked to this one. */
  range: boolean;
  /** ⌘ on a Mac, Ctrl elsewhere: add or remove one row. */
  toggle: boolean;
}

export interface Selection {
  /** The row a Shift-click counts from (the last one picked). */
  anchor: string | null;
  ids: readonly string[];
}

export const NO_SELECTION: Selection = { anchor: null, ids: [] };

/**
 * The selection after a click on `id`, in list order (`order`); null for a
 * plain click, which opens the chat instead. A Shift-click with nothing
 * picked yet starts from the chat that is open (`openId`), as in a file list.
 */
export const selectionAfterClick = (
  current: Selection,
  order: readonly string[],
  id: string,
  click: RowClick,
  openId?: string | null
): Selection | null => {
  if (click.range) {
    const anchor = current.anchor ?? openId ?? id;
    const from = order.indexOf(anchor);
    const to = order.indexOf(id);
    if (from === -1 || to === -1) {
      return { anchor: id, ids: [id] };
    }
    const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    const ids = new Set([...current.ids, ...range]);
    return { anchor, ids: order.filter((each) => ids.has(each)) };
  }
  if (click.toggle) {
    const picked = new Set(current.ids);
    // The first ⌘-click while a chat is open picks that one too.
    if (
      picked.size === 0 &&
      openId &&
      openId !== id &&
      order.includes(openId)
    ) {
      picked.add(openId);
    }
    if (picked.has(id)) {
      picked.delete(id);
    } else {
      picked.add(id);
    }
    return { anchor: id, ids: order.filter((each) => picked.has(each)) };
  }
  return null;
};

/** The selection without the rows that left the list (archived, deleted). */
export const keepListed = (
  current: Selection,
  order: readonly string[]
): Selection => {
  const listed = new Set(order);
  const ids = current.ids.filter((id) => listed.has(id));
  if (ids.length === current.ids.length) {
    return current;
  }
  const anchor =
    current.anchor !== null && listed.has(current.anchor)
      ? current.anchor
      : null;
  return { anchor, ids };
};

/** "1 chat", "3 chats". */
export const chatCount = (count: number): string =>
  `${count} ${count === 1 ? "chat" : "chats"}`;

/** What `chats.removalPreview` counted for the chats about to go. */
export interface RemovalPreview {
  apps: number;
  chats: number;
  files: number;
  messages: number;
  results: number;
  tasks: number;
  working: number;
}

/** The preview's counts stop here per chat ("100+"). */
export const PREVIEW_COUNT_MAX = 100;

const counted = (count: number, one: string, many: string, chats: number) => {
  const word = count === 1 ? one : many;
  const capped = count >= PREVIEW_COUNT_MAX * Math.max(chats, 1);
  return `${count}${capped ? "+" : ""} ${word}`;
};

const listed = (parts: readonly string[]): string => {
  if (parts.length <= 1) {
    return parts.join("");
  }
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
};

/**
 * The delete dialog's lines: what goes for good, what stops first, and
 * what stays. `title` names a single chat.
 */
export const removalLines = (
  preview: RemovalPreview | undefined,
  { count, title }: { count: number; title?: string }
): { goes: string; stays: string; stops: string | null } => {
  const what =
    count === 1 && title ? `“${title}”` : `These ${chatCount(count)}`;
  const parts = ["the conversation"];
  if (preview) {
    const { chats } = preview;
    if (preview.messages > 0) {
      parts[0] = counted(preview.messages, "message", "messages", chats);
    }
    if (preview.apps > 0) {
      parts.push(counted(preview.apps, "app", "apps", chats));
    }
    if (preview.results > 0) {
      parts.push(counted(preview.results, "result", "results", chats));
    }
    if (preview.files > 0) {
      parts.push(
        counted(preview.files, "attached file", "attached files", chats)
      );
    }
  }
  parts.push("every run's history and live state");
  const goes = `${what} will be deleted for good: ${listed(parts)}. This can't be undone.`;
  let stops: string | null = null;
  if (preview && preview.working > 0) {
    stops =
      count === 1
        ? "Handoff is replying in this chat right now. Deleting stops it first."
        : `Handoff is replying in ${preview.working} of them right now. Deleting stops it first.`;
  }
  const taskLine =
    preview && preview.tasks > 0
      ? `${counted(preview.tasks, "task", "tasks", preview.chats)} started here stay under Tasks`
      : "Tasks started here stay under Tasks";
  return {
    goes,
    stops,
    stays: `${taskLine}, and routines keep running. To keep the chat out of the way instead, archive it.`,
  };
};

/** The toast after archiving: "Archived “Plan”", "Archived 3 chats". */
export const archivedToast = (count: number, title?: string): string =>
  count === 1 && title ? `Archived “${title}”` : `Archived ${chatCount(count)}`;

/** The toast after deleting. */
export const deletedToast = (count: number, title?: string): string =>
  count === 1 && title ? `Deleted “${title}”` : `Deleted ${chatCount(count)}`;
