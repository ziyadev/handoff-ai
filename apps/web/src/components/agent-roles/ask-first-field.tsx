import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useId, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  ASK_FIRST_ITEM_MAX,
  addAskFirstItem,
  MAX_ASK_FIRST,
  removeAskFirstItem,
} from "#/lib/ask-first.ts";

const AskFirstRow = ({
  item,
  onRemove,
}: {
  item: string;
  onRemove: (item: string) => void;
}) => {
  const remove = useCallback(() => onRemove(item), [item, onRemove]);
  return (
    <li className="group border-divider flex min-h-10 items-center gap-3 border-t py-1.5 pr-1.5 pl-3.5 first:border-t-0">
      <span className="min-w-0 flex-1 text-sm break-words">{item}</span>
      <Button
        aria-label={`Remove: ${item}`}
        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100"
        onClick={remove}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <Icon icon={Cancel01Icon} />
      </Button>
    </li>
  );
};

/**
 * The role's "Ask me first before…" list: short plain-language items its
 * workers stop and check with a person about. Enter or Add puts the typed
 * item at the end (never submits the sheet).
 */
export const AskFirstField = ({
  empty = "Nothing yet: it goes ahead without asking.",
  hint = "It stops and checks with you before doing any of these.",
  value,
  onChange,
}: {
  /** The line an empty list shows. */
  empty?: string;
  /** The line above the list. */
  hint?: string;
  onChange: (next: string[]) => void;
  value: readonly string[];
}) => {
  const id = useId();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const full = value.length >= MAX_ASK_FIRST;

  const add = useCallback(() => {
    const result = addAskFirstItem(value, text);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    onChange(result.list);
    setText("");
    setProblem(null);
  }, [onChange, text, value]);
  const remove = useCallback(
    (item: string) => onChange(removeAskFirstItem(value, item)),
    [onChange, value]
  );
  const type = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setText(event.target.value);
    setProblem(null);
  }, []);
  const addOnEnter = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        add();
      }
    },
    [add]
  );

  return (
    <div className="flex flex-col gap-2">
      <p className="text-fg-2 text-sm" id={`${id}-hint`}>
        {hint}
      </p>
      <ul
        aria-label="Ask me first before"
        className="overflow-hidden rounded-xl border"
      >
        {value.map((item) => (
          <AskFirstRow item={item} key={item} onRemove={remove} />
        ))}
        {value.length === 0 ? (
          <li className="text-fg-3 px-3.5 py-2.5 text-sm">{empty}</li>
        ) : null}
      </ul>
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Input
            aria-describedby={problem ? `${id}-problem` : `${id}-hint`}
            aria-invalid={problem ? true : undefined}
            aria-label="Something to ask you about first"
            disabled={full}
            maxLength={ASK_FIRST_ITEM_MAX}
            onChange={type}
            onKeyDown={addOnEnter}
            placeholder={
              full
                ? `Up to ${MAX_ASK_FIRST} items`
                : "Add one, e.g. publishing the video"
            }
            value={text}
          />
          {problem ? (
            <p className="text-red text-xs" id={`${id}-problem`}>
              {problem}
            </p>
          ) : null}
        </div>
        <Button
          disabled={full || text.trim().length === 0}
          onClick={add}
          type="button"
          variant="secondary"
        >
          <Icon icon={Add01Icon} />
          Add
        </Button>
      </div>
    </div>
  );
};
