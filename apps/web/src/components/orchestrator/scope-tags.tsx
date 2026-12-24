import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useState } from "react";
import { Icon } from "#/components/ui/icon.tsx";

const TAG_MAX = 32;
const TRAILING_COMMA = /,$/u;

const ScopeTag = ({
  tag,
  readOnly,
  onRemove,
}: {
  onRemove: (tag: string) => void;
  readOnly: boolean;
  tag: string;
}) => {
  const remove = useCallback(() => onRemove(tag), [onRemove, tag]);
  return (
    <li
      className={cn(
        "rounded-pill border-border bg-surface-2 text-fg-2 inline-flex h-6 items-center gap-1 border pl-2 text-xs font-medium",
        readOnly ? "pr-2" : "pr-0.5"
      )}
    >
      {tag}
      {readOnly ? null : (
        <button
          aria-label={`Remove ${tag}`}
          className="text-fg-3 hover:bg-surface-3 hover:text-foreground grid size-[20px] place-items-center rounded-full transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
          onClick={remove}
          type="button"
        >
          <Icon aria-hidden="true" className="size-3" icon={Cancel01Icon} />
        </button>
      )}
    </li>
  );
};

/** Editable list of short scope tags: Enter or comma adds, × removes. */
export const ScopeTags = ({
  value,
  onChange,
  label = "Scope",
  id,
  readOnly = false,
}: {
  id?: string;
  label?: string;
  onChange: (value: string[]) => void;
  readOnly?: boolean;
  value: string[];
}) => {
  const [draft, setDraft] = useState("");
  const add = useCallback(() => {
    const tag = draft.trim().replace(TRAILING_COMMA, "");
    setDraft("");
    if (
      !tag ||
      value.some((item) => item.toLowerCase() === tag.toLowerCase())
    ) {
      return;
    }
    onChange([...value, tag]);
  }, [draft, onChange, value]);
  const remove = useCallback(
    (tag: string) => onChange(value.filter((item) => item !== tag)),
    [onChange, value]
  );
  const onDraft = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
    []
  );
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        add();
        return;
      }
      if (event.key === "Backspace" && !draft && value.length > 0) {
        onChange(value.slice(0, -1));
      }
    },
    [add, draft, onChange, value]
  );

  return (
    <div className="border-input focus-within:border-ring flex min-h-7.5 flex-wrap items-center gap-1 rounded-md border px-1 py-[3px] transition-[border-color,box-shadow] focus-within:shadow-[0_0_0_3px_var(--brand-soft)]">
      {value.length > 0 ? (
        <ul aria-label={label} className="contents">
          {value.map((tag) => (
            <ScopeTag
              key={tag}
              onRemove={remove}
              readOnly={readOnly}
              tag={tag}
            />
          ))}
        </ul>
      ) : null}
      <input
        aria-label={`Add to ${label.toLowerCase()}`}
        className="placeholder:text-fg-3 h-6 min-w-[120px] flex-1 bg-transparent px-1.5 text-sm outline-none disabled:hidden"
        disabled={readOnly}
        id={id}
        maxLength={TAG_MAX}
        onBlur={add}
        onChange={onDraft}
        onKeyDown={onKeyDown}
        placeholder={value.length > 0 ? "Add another" : "e.g. Secrets, CVEs"}
        value={draft}
      />
    </div>
  );
};
