// Task codes ("HND-12") are for links and Details, not for reading: in
// message text a task reads as its name. `plainTaskRefs` rewrites the codes
// in a message (a link to a task, or a bare code, with the title quoted after
// it or not) into a Markdown link labelled with the task's name, which the
// renderer shows as a link to the task. Code spans keep what they say.

/** What the reader knows about the codes in a message. */
export interface TaskTitles {
  /** The thread being read: its own code reads "this task", unlinked. */
  selfKey?: string;
  /** A task's name by its upper-case code, when it is known. */
  titleOf: (key: string) => string | undefined;
}

const TASK_REF =
  /(?:\[(?<linkKey>HND-\d{1,9})\]\((?<href>\/threads\/hnd-\d{1,9})\)|(?<![\w/@.\-[])(?<key>HND-\d{1,9})(?![\w@\-\]]|\.\w))(?<quoted>[ \t]+["“](?<title>[^"”\n]{1,200})["”])?/giu;
const BRACKETS = /[[\]]/gu;
const THIS_TASK = "this task";

const rewrite = (text: string, titles: TaskTitles): string => {
  let out = "";
  let last = 0;
  for (const match of text.matchAll(TASK_REF)) {
    const groups = match.groups ?? {};
    const key = (groups.linkKey ?? groups.key ?? "").toUpperCase();
    const quoted = groups.title?.trim();
    let end = match.index + match[0].length;
    out += text.slice(last, match.index);
    if (!quoted && key === titles.selfKey?.toUpperCase()) {
      out += THIS_TASK;
      last = end;
      continue;
    }
    const known = titles.titleOf(key);
    // "HND-3 Shop tracker is stuck": the name already follows the code.
    if (!quoted && known && text.startsWith(` ${known}`, end)) {
      end += known.length + 1;
    }
    const title = (quoted || known || THIS_TASK).replace(BRACKETS, "");
    const href = groups.href ?? `/threads/${key.toLowerCase()}`;
    out += `[${title}](${href})`;
    last = end;
  }
  return out + text.slice(last);
};

/** `text` with each task code read as the task's name (code spans aside). */
export const plainTaskRefs = (text: string, titles: TaskTitles): string => {
  if (!text.toUpperCase().includes("HND-")) {
    return text;
  }
  // Odd segments sit between backticks.
  return text
    .split("`")
    .map((segment, index) =>
      index % 2 === 1 ? segment : rewrite(segment, titles)
    )
    .join("`");
};
