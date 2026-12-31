import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useCallback, useMemo } from "react";
import { AppIconTile } from "#/components/apps/app-icon.tsx";
import { useTalkables } from "#/components/chat/composer/talk-to-switcher.tsx";
import { keepFocus } from "#/components/composer/composer-frame.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { useApps } from "#/lib/artifacts.ts";
import type { EntityMentionable } from "#/lib/entity-mentions.ts";
import { appMentionables } from "#/lib/entity-mentions.ts";

// The `@` picker's apps and their chips in the composer (lib/entity-mentions.ts).

/**
 * Everything a message can @mention, with its handle: the workspace's apps.
 * Agents' handles stay theirs (an app named like one gets `-2`).
 */
export const useEntityMentionables = (): EntityMentionable[] => {
  const { apps } = useApps();
  const talkables = useTalkables();
  return useMemo(
    () =>
      appMentionables(
        apps,
        talkables.map((item) => item.handle)
      ),
    [apps, talkables]
  );
};

const ICON_SIZES = {
  xs: "size-3.5 rounded-[4px] [&_svg]:size-2.5",
  sm: "size-5 rounded-[5px] [&_svg]:size-3",
  md: "size-7 rounded-md [&_svg]:size-3.5",
  lg: "size-8 rounded-md [&_svg]:size-4",
} as const;

/** A mentionable's icon: an app's icon on a tint of its accent. */
export const EntityMentionIcon = ({
  item,
  size = "md",
}: {
  item: Pick<EntityMentionable, "accent" | "icon">;
  size?: keyof typeof ICON_SIZES;
}) => (
  <AppIconTile
    accent={item.accent}
    className={ICON_SIZES[size]}
    icon={item.icon}
    size="sm"
  />
);

interface MentionChipProps {
  item: EntityMentionable;
  onRemove: (item: EntityMentionable) => void;
}

/**
 * A mentioned app in the composer's header (DESIGN.md 12 header chip: 40px,
 * its icon as the 32px lead, the name over its mono `@handle`, a 20px ×);
 * removing it removes its `@handle` from the text.
 */
export const EntityMentionChip = ({ item, onRemove }: MentionChipProps) => {
  const remove = useCallback(() => onRemove(item), [item, onRemove]);
  return (
    <li
      className="bg-background animate-pop-in relative flex h-10 max-w-[220px] items-center gap-2 rounded-lg py-1 pr-7 pl-1 shadow-[0_0_0_1px_var(--border)]"
      data-mention-chip={item.handle}
    >
      <EntityMentionIcon item={item} size="lg" />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-medium">{item.label}</span>
        <span className="text-2xs text-fg-3 truncate font-mono">
          @{item.handle}
        </span>
      </span>
      <button
        aria-label={`Remove mention of ${item.label}`}
        className="text-fg-3 hover:text-foreground hover:bg-surface-2 rounded-pill absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        onClick={remove}
        onMouseDown={keepFocus}
        type="button"
      >
        <Icon className="size-3" icon={Cancel01Icon} />
      </button>
    </li>
  );
};
