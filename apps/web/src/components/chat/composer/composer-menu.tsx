import { cn } from "cn";
import type { ReactNode } from "react";
import { Fragment, useCallback, useEffect } from "react";
import { keepFocus } from "#/components/composer/composer-frame.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";

// The `/` and `@` lists over the Home chat composer (DESIGN.md 5.12 popover):
// a listbox driven from the textarea (aria-activedescendant), so arrows,
// Enter and Tab never leave the text.

export interface ComposerMenuItem {
  detail?: string;
  /** A small heading over the first item of each group ("Orchestrators"). */
  group?: string;
  icon: ReactNode;
  id: string;
  label: string;
  /** The icon is a tile of its own (an app's): no sunken tile around it. */
  ownTile?: boolean;
  /** Mono text on the right (`/task`, `@fixer`). */
  trailing?: string;
}

export const menuOptionId = (listId: string, itemId: string) =>
  `${listId}-${itemId}`;

interface OptionProps {
  active: boolean;
  index: number;
  item: ComposerMenuItem;
  listId: string;
  onHover: (index: number) => void;
  onPick: (index: number) => void;
}

const MenuOption = ({
  active,
  index,
  item,
  listId,
  onHover,
  onPick,
}: OptionProps) => {
  const pick = useCallback(() => onPick(index), [index, onPick]);
  const hover = useCallback(() => onHover(index), [index, onHover]);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard selection is handled by the combobox textarea (aria-activedescendant)
    <div
      aria-selected={active}
      className={cn(
        "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5",
        active && "bg-surface-2"
      )}
      id={menuOptionId(listId, item.id)}
      onClick={pick}
      onMouseDown={keepFocus}
      onMouseMove={hover}
      role="option"
      tabIndex={-1}
    >
      {item.ownTile ? (
        item.icon
      ) : (
        <span className="bg-sunken text-fg-2 grid size-7 shrink-0 place-items-center rounded-md">
          {item.icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-sm font-medium">{item.label}</span>
        {item.detail ? (
          <span className="text-fg-3 truncate text-xs">{item.detail}</span>
        ) : null}
      </span>
      {item.trailing ? (
        <span className="text-fg-3 shrink-0 font-mono text-xs">
          {item.trailing}
        </span>
      ) : null}
    </div>
  );
};

interface ComposerMenuProps {
  activeIndex: number;
  heading: string;
  id: string;
  items: readonly ComposerMenuItem[];
  onHover: (index: number) => void;
  onPick: (index: number) => void;
  /** Above the composer when docked at the bottom, below it in the middle. */
  placement: "above" | "below";
}

export const ComposerMenu = ({
  activeIndex,
  heading,
  id,
  items,
  onHover,
  onPick,
  placement,
}: ComposerMenuProps) => {
  const active = items[activeIndex];
  const activeId = active ? menuOptionId(id, active.id) : undefined;
  // Keep the highlighted option visible while arrowing through the list.
  useEffect(() => {
    if (activeId) {
      document
        .querySelector(`#${CSS.escape(activeId)}`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [activeId]);
  return (
    <div
      className={cn(
        "bg-popover shadow-pop animate-pop-in absolute left-0 z-30 flex w-80 max-w-full flex-col overflow-hidden rounded-xl",
        placement === "above"
          ? "bottom-[calc(100%+8px)]"
          : "top-[calc(100%+8px)]"
      )}
      data-slot="composer-menu"
    >
      <p
        aria-hidden="true"
        className="text-fg-3 text-2xs px-3 pt-2.5 pb-1 font-semibold tracking-[0.06em] uppercase"
      >
        {heading}
      </p>
      <div
        aria-label={heading}
        className="max-h-[min(300px,45vh)] overflow-y-auto px-1 pb-1"
        id={id}
        role="listbox"
      >
        {items.map((item, index) => (
          <Fragment key={item.id}>
            {item.group && item.group !== items[index - 1]?.group ? (
              <p
                className="text-fg-4 text-2xs px-2 pt-2 pb-0.5 font-medium"
                data-slot="composer-menu-group"
                role="presentation"
              >
                {item.group}
              </p>
            ) : null}
            <MenuOption
              active={index === activeIndex}
              index={index}
              item={item}
              listId={id}
              onHover={onHover}
              onPick={onPick}
            />
          </Fragment>
        ))}
      </div>
      <p
        aria-hidden="true"
        className="border-divider text-fg-3 text-2xs flex items-center gap-1.5 border-t px-3 py-1.5"
      >
        <Kbd className="h-4 min-w-4 px-1 text-[11px]">↑↓</Kbd> move
        <Kbd className="h-4 min-w-4 px-1 text-[11px]">↵</Kbd> pick
        <Kbd className="h-4 min-w-4 px-1 text-[11px]">esc</Kbd> close
      </p>
    </div>
  );
};
