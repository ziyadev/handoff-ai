import { Cancel01Icon } from "@hugeicons/core-free-icons";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useCallback, useState } from "react";
import { Icon } from "#/components/ui/icon.tsx";

interface TagInputProps {
  /** Accessible name of the text box. */
  label: string;
  /** Applied to each entry before it is added; return "" to drop it. */
  normalize?: (value: string) => string;
  onChange: (values: string[]) => void;
  placeholder?: string;
  values: readonly string[];
}

const identity = (value: string) => value.trim();

/** Chips plus a text box: Enter or a comma adds, Backspace on empty removes. */
export const TagInput = ({
  label,
  values,
  onChange,
  placeholder,
  normalize = identity,
}: TagInputProps) => {
  const [draft, setDraft] = useState("");

  const commit = useCallback(
    (raw: string) => {
      const next = [...values];
      for (const part of raw.split(",")) {
        const value = normalize(part);
        if (value && !next.includes(value)) {
          next.push(value);
        }
      }
      setDraft("");
      if (next.length !== values.length) {
        onChange(next);
      }
    },
    [normalize, onChange, values]
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        commit(draft);
      } else if (event.key === "Backspace" && draft === "" && values.length) {
        onChange(values.slice(0, -1));
      }
    },
    [commit, draft, onChange, values]
  );
  const onInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
    []
  );
  const onBlur = useCallback(() => commit(draft), [commit, draft]);
  const remove = (value: string) => () =>
    onChange(values.filter((item) => item !== value));

  return (
    <div className="bg-background border-border-strong focus-within:border-ring flex min-h-7.5 flex-wrap items-center gap-1 rounded-md border px-1.5 py-1 focus-within:shadow-[0_0_0_3px_var(--brand-soft)]">
      {values.map((value) => (
        <span
          className="bg-surface-2 inline-flex h-5.5 items-center gap-1 rounded-md pr-0.5 pl-1.5 font-mono text-xs"
          key={value}
        >
          {value}
          <button
            aria-label={`Remove ${value}`}
            className="text-fg-3 hover:text-foreground focus-visible:text-foreground grid size-4 place-items-center rounded-xs outline-none"
            onClick={remove(value)}
            type="button"
          >
            <Icon className="size-3" icon={Cancel01Icon} />
          </button>
        </span>
      ))}
      <input
        aria-label={label}
        className="placeholder:text-fg-3 min-w-24 flex-1 bg-transparent px-1 text-sm outline-none"
        onBlur={onBlur}
        onChange={onInput}
        onKeyDown={onKeyDown}
        placeholder={values.length === 0 ? placeholder : undefined}
        value={draft}
      />
    </div>
  );
};
