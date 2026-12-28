import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import {
  Add01Icon,
  ArrowRight01Icon,
  File02Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { useMutation } from "convex/react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { ChangesFeed } from "#/components/brain/changes-feed.tsx";
import { SkillPicker } from "#/components/skills/skill-picker.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import type { SkillOwner } from "#/lib/skills.ts";
import { ownerTarget, skillErrorMessage } from "#/lib/skills.ts";
import { useCanManageTeam } from "#/lib/team.ts";

// The "Brain" section of an orchestrator's or agent role's settings: its own
// files, stored in Handoff (never in anyone's project folder). AGENT.md is
// its instructions, USER.md what it knows about the people, MEMORY.md what
// it learned, and skills/<name>/SKILL.md its skills. People open and edit
// them here; agents change them with their file tools. Every change, theirs
// or the agent's, is in Recent changes with Undo. Saves apply right away.

export interface BrainTarget {
  id: string;
  kind: "orchestrator" | "role";
}

interface AgentFile {
  content: string;
  description: string | null;
  editable: boolean;
  path: string;
  source: string | null;
}

const NEW_SKILL_TEMPLATE = `---
name: new-skill
description: Use when …
---

1. `;

const NEW_SKILL_PATH = "skills/new-skill/SKILL.md";

/** Enter in the path field must not submit the settings form around it. */
const keepEnter = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === "Enter") {
    event.preventDefault();
  }
};

const FILE_HINTS: Record<string, string> = {
  "AGENT.md": "Who it is and how it works",
  "USER.md": "What it knows about you and your team",
  "MEMORY.md": "What it learned from its work",
};

const fileHint = (file: AgentFile): string => {
  const hint = FILE_HINTS[file.path];
  if (hint) {
    return hint;
  }
  if (file.description) {
    return file.description;
  }
  return file.source ? `From ${file.source}` : "Skill file";
};

const FileRow = ({
  file,
  onOpen,
  selected,
}: {
  file: AgentFile;
  onOpen: (path: string) => void;
  selected: boolean;
}) => {
  const open = useCallback(() => onOpen(file.path), [file.path, onOpen]);
  const empty = file.content.trim().length === 0;
  return (
    <li className="border-divider border-t first:border-t-0">
      <button
        aria-pressed={selected}
        className={cn(
          "hover:bg-surface-2 flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]",
          selected && "bg-brand-soft hover:bg-brand-soft"
        )}
        onClick={open}
        type="button"
      >
        <Icon className="text-fg-3 size-4 shrink-0" icon={File02Icon} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[12.5px]">
            {file.path}
          </span>
          <span className="text-fg-3 block truncate text-xs">
            {empty ? "Empty" : fileHint(file)}
          </span>
        </span>
        <Icon className="text-fg-4 size-3 shrink-0" icon={ArrowRight01Icon} />
      </button>
    </li>
  );
};

interface EditorState {
  content: string;
  /** A new skill: the path is editable. */
  isNew: boolean;
  path: string;
}

const FileEditor = ({
  file,
  onClose,
  readOnly,
  state,
  setState,
  target,
}: {
  file: AgentFile | undefined;
  onClose: () => void;
  readOnly: boolean;
  setState: (next: EditorState) => void;
  state: EditorState;
  target: BrainTarget;
}) => {
  const write = useMutation(api.agentFiles.write);
  const remove = useMutation(api.agentFiles.remove);
  const [busy, setBusy] = useState(false);
  const pathId = useId();
  const contentId = useId();
  const editable = !readOnly && (file?.editable ?? true);
  const dirty = state.isNew || state.content !== (file?.content ?? "");
  const deletable = editable && !state.isNew && state.path !== "AGENT.md";
  const onPath = useCallback(
    (event: ChangeEvent<HTMLInputElement>) =>
      setState({ ...state, path: event.target.value }),
    [setState, state]
  );
  const onContent = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) =>
      setState({ ...state, content: event.target.value }),
    [setState, state]
  );
  const save = useCallback(async () => {
    setBusy(true);
    try {
      await write({ ...target, path: state.path, content: state.content });
      toast.success(`Saved ${state.path}`);
      setState({ ...state, isNew: false });
    } catch (error) {
      toast.error(skillErrorMessage(error, `Couldn't save ${state.path}.`));
    } finally {
      setBusy(false);
    }
  }, [setState, state, target, write]);
  const del = useCallback(async () => {
    setBusy(true);
    try {
      await remove({ ...target, path: state.path });
      toast.success(`Deleted ${state.path}`);
      onClose();
    } catch (error) {
      toast.error(skillErrorMessage(error, `Couldn't delete ${state.path}.`));
    } finally {
      setBusy(false);
    }
  }, [onClose, remove, state.path, target]);
  return (
    <div className="bg-background flex flex-col gap-2.5 rounded-xl border p-3.5">
      {state.isNew ? (
        <div className="flex flex-col gap-1">
          <label className="text-fg-2 text-xs" htmlFor={pathId}>
            Path
          </label>
          <Input
            className="font-mono"
            id={pathId}
            onChange={onPath}
            onKeyDown={keepEnter}
            value={state.path}
          />
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-medium">
            {state.path}
          </span>
          {file && !file.editable ? (
            <span className="text-fg-3 shrink-0 text-xs">
              Marketplace skill · read-only
            </span>
          ) : null}
        </div>
      )}
      <label className="sr-only" htmlFor={contentId}>
        {state.path}
      </label>
      <Textarea
        className="min-h-56 font-mono text-[12.5px] leading-[1.55]"
        id={contentId}
        onChange={onContent}
        readOnly={!editable}
        value={state.content}
      />
      <div className="flex items-center gap-2">
        {deletable ? (
          <Button
            disabled={busy}
            onClick={del}
            size="sm"
            type="button"
            variant="ghost"
          >
            Delete
          </Button>
        ) : null}
        <span className="flex-1" />
        <Button onClick={onClose} size="sm" type="button" variant="ghost">
          Close
        </Button>
        {editable ? (
          <Button
            disabled={busy || !dirty}
            onClick={save}
            size="sm"
            type="button"
          >
            Save
          </Button>
        ) : null}
      </div>
    </div>
  );
};

export type BrainOwnerProps = SkillOwner;

/**
 * An agent's files as a list: open one to read or edit it, write a new
 * skill, or add one from the workspace or skills.sh. Standalone: the agent
 * peek, the profile and the settings sheets mount it.
 */
export const BrainFiles = (
  props: BrainOwnerProps & {
    /** Only these files (e.g. MEMORY.md and USER.md); default all. */
    paths?: readonly string[];
    /** Defaults to whether the viewer may manage agents. */
    readOnly?: boolean;
    /** The Add skill / Write a skill row (default shown). */
    skillActions?: boolean;
  }
) => {
  const canManage = useCanManageTeam();
  const readOnly = props.readOnly ?? !canManage;
  const target = ownerTarget(props);
  const { data: all } = useQuery(convexQuery(api.agentFiles.list, target));
  const { paths } = props;
  const files = paths ? all?.filter((file) => paths.includes(file.path)) : all;
  const [editor, setEditor] = useState<EditorState | null>(null);
  const openFile = useCallback(
    (path: string) => {
      const file = files?.find((item) => item.path === path);
      setEditor({ path, content: file?.content ?? "", isNew: false });
    },
    [files]
  );
  const newSkill = useCallback(
    () =>
      setEditor({
        path: NEW_SKILL_PATH,
        content: NEW_SKILL_TEMPLATE,
        isNew: true,
      }),
    []
  );
  const close = useCallback(() => setEditor(null), []);
  const current = editor
    ? files?.find((item) => item.path === editor.path)
    : undefined;
  return (
    <div className="flex flex-col gap-2.5">
      {files === undefined ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : (
        <ul className="bg-background overflow-hidden rounded-xl border">
          {files.map((file) => (
            <FileRow
              file={file}
              key={file.path}
              onOpen={openFile}
              selected={editor?.path === file.path}
            />
          ))}
        </ul>
      )}
      {editor ? (
        <FileEditor
          file={current}
          key={editor.isNew ? "new" : editor.path}
          onClose={close}
          readOnly={readOnly}
          setState={setEditor}
          state={editor}
          target={target}
        />
      ) : null}
      {readOnly || editor?.isNew || props.skillActions === false ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <SkillPicker {...props} />
          <Button onClick={newSkill} size="sm" type="button" variant="ghost">
            <Icon icon={Add01Icon} />
            Write a skill
          </Button>
        </div>
      )}
    </div>
  );
};

/** BrainFiles, then its Recent changes: the settings sheets' Brain section. */
export const BrainSection = (props: BrainOwnerProps) => (
  <div className="flex flex-col gap-2.5">
    <BrainFiles {...props} />
    <h4 className="text-fg-2 mt-2 text-sm font-medium">Recent changes</h4>
    <ChangesFeed {...props} />
  </div>
);
