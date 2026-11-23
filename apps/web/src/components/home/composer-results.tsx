import { CornerDownLeftIcon, SentIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { MouseEvent, ReactNode } from "react";
import { Fragment, useCallback } from "react";
import type { PaletteItem } from "#/components/command-palette.tsx";
import {
  PaletteItemHint,
  PaletteItemIcon,
} from "#/components/command-palette.tsx";
import type { MatchedGroup } from "#/components/home/composer-matches.ts";
import { CommandFooter } from "#/components/ui/command.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";

export const optionId = (listId: string, index: number) =>
  `${listId}-option-${index}`;

// Keeps focus in the composer textarea while an option is clicked.
const keepFocus = (event: MouseEvent) => event.preventDefault();

interface ResultOptionProps {
  active: boolean;
  children: ReactNode;
  index: number;
  listId: string;
  onActivate: (index: number) => void;
  onSelect: (index: number) => void;
}

// One 38px row (DESIGN.md 5.14 item). Keyboard selection is driven from the
// textarea (aria-activedescendant), so rows never take focus themselves.
const ResultOption = ({
  active,
  children,
  index,
  listId,
  onActivate,
  onSelect,
}: ResultOptionProps) => {
  const activate = useCallback(() => onActivate(index), [index, onActivate]);
  const select = useCallback(() => onSelect(index), [index, onSelect]);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the combobox textarea via aria-activedescendant.
    <div
      aria-selected={active}
      className="data-[selected=true]:bg-surface-2 [&_svg:not([class*='text-'])]:text-fg-2 flex h-[38px] cursor-default items-center gap-2.5 rounded-md px-2.5 text-base select-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
      data-selected={active}
      id={optionId(listId, index)}
      onClick={select}
      onMouseDown={keepFocus}
      onMouseMove={activate}
      role="option"
      tabIndex={-1}
    >
      {children}
    </div>
  );
};

const GroupHeading = ({ children }: { children: ReactNode }) => (
  <div
    className="text-2xs text-fg-3 px-2.5 pt-2.5 pb-1 font-semibold tracking-[0.06em] uppercase"
    role="presentation"
  >
    {children}
  </div>
);

interface ComposerResultsProps {
  /** Index into the flattened options; the hand-off row is last. */
  activeIndex: number;
  groups: MatchedGroup[];
  handOffLabel: string;
  handOffTarget: string;
  id: string;
  mode: "inline" | "sheet";
  onActivate: (index: number) => void;
  /** Runs the option at `index` (the last index is the hand-off row). */
  onSelect: (index: number) => void;
  text: string;
}

/** Palette entries in display order, so indices match the rendered rows. */
export const flattenMatches = (groups: MatchedGroup[]): PaletteItem[] =>
  groups.flatMap((group) => group.items);

// DESIGN.md 12: the composer's inline results. Same rows as the ⌘K palette
// (5.14), always ending with the "Hand off" row, which is the Enter default.
export const ComposerResults = ({
  activeIndex,
  groups,
  handOffLabel,
  handOffTarget,
  id,
  mode,
  onActivate,
  onSelect,
  text,
}: ComposerResultsProps) => {
  let index = -1;
  const handOffIndex = flattenMatches(groups).length;

  return (
    <div
      className={cn(
        "bg-popover overflow-hidden",
        mode === "inline" &&
          "animate-pop-in shadow-pop absolute inset-x-0 top-[calc(100%+6px)] z-20 rounded-xl",
        mode === "sheet" && "border-divider border-t"
      )}
    >
      <div
        aria-label="Suggestions"
        className="max-h-[min(360px,50vh)] overflow-y-auto p-1.5"
        id={id}
        role="listbox"
      >
        {groups.map((group) => (
          <Fragment key={group.id}>
            <GroupHeading>{group.heading}</GroupHeading>
            {group.items.map((item) => {
              index += 1;
              return (
                <ResultOption
                  active={activeIndex === index}
                  index={index}
                  key={item.id}
                  listId={id}
                  onActivate={onActivate}
                  onSelect={onSelect}
                >
                  <PaletteItemIcon item={item} />
                  <span className="truncate">{item.label}</span>
                  <PaletteItemHint item={item} />
                </ResultOption>
              );
            })}
          </Fragment>
        ))}
        {groups.length > 0 ? (
          <div className="bg-divider -mx-1.5 my-1 h-px" role="presentation" />
        ) : null}
        <ResultOption
          active={activeIndex === handOffIndex}
          index={handOffIndex}
          listId={id}
          onActivate={onActivate}
          onSelect={onSelect}
        >
          <Icon className="text-primary" icon={SentIcon} />
          <span className="min-w-0 truncate">
            <span className="font-medium">{handOffLabel}:</span>{" "}
            <span className="text-fg-2">{text.trim()}</span>
          </span>
          <span className="text-fg-3 ml-auto flex shrink-0 items-center gap-2 text-xs">
            <span className="max-sm:hidden">{handOffTarget}</span>
            <Kbd>
              <Icon icon={CornerDownLeftIcon} />
            </Kbd>
          </span>
        </ResultOption>
      </div>
      <CommandFooter className="max-sm:hidden">
        <span>↑↓ navigate</span>
        <span>↵ select</span>
        <span>⇧↵ new line</span>
        <span>Esc close</span>
      </CommandFooter>
    </div>
  );
};
