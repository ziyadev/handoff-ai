import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { lazy, Suspense } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "#/components/ui/collapsible.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";

const ActivityCards = lazy(async () => {
  const module = await import("#/components/home/activity-cards.tsx");
  return { default: module.ActivityCards };
});

/** Sessions, signals and the week's numbers, folded until someone looks. */
export const MoreActivity = () => (
  <Collapsible>
    <CollapsibleTrigger className="group text-fg-3 hover:text-foreground flex items-center gap-1.5 rounded-md px-1 py-1 text-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
      More activity
      <Icon
        className="size-3 transition-transform group-data-[state=open]:rotate-180"
        icon={ArrowDown01Icon}
      />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <Suspense fallback={<Skeleton className="mt-3 h-32 rounded-xl" />}>
        <ActivityCards />
      </Suspense>
    </CollapsibleContent>
  </Collapsible>
);
