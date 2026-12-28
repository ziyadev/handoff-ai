import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import { managerOffer } from "@handoff/backend/convex/businessManagerModel";
import { Store01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { composerDefaultsQuery } from "#/components/chat/chat-input.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { toastTeamError, useCanManageTeam } from "#/lib/team.ts";

// "Create a manager for your business" (orgChart.createManager): when what
// someone types or sends describes their business ("I have a phone shop in
// Riyadh") or spans several areas (posts, the website and stock), offer ONE
// agent that runs it. It starts with no departments and
// adds them, behind your yes, when the work needs them.

interface BusinessManagerOfferProps {
  className?: string;
  /** The new manager: the chat talks to it from here. */
  onCreated: (managerId: Id<"orchestrators">) => void;
  text: string;
}

export const BusinessManagerOffer = ({
  className,
  onCreated,
  text,
}: BusinessManagerOfferProps) => {
  const canManage = useCanManageTeam();
  const createManager = useMutation(api.orgChart.createManager);
  const [creating, setCreating] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  // One manager per workspace is the offer; a second one is a team like any.
  const { data: defaults } = useQuery(composerDefaultsQuery);
  const offer = managerOffer(text);
  const name = offer?.name;
  const dismiss = useCallback(() => setDismissed(name), [name]);
  const create = useCallback(async () => {
    setCreating(true);
    try {
      const created = await createManager({ description: text });
      toast.success(`${created.name} is ready. Tell it what you need.`);
      onCreated(created.id);
    } catch (error) {
      toastTeamError(error, "Couldn't create the manager.");
    } finally {
      setCreating(false);
    }
  }, [createManager, onCreated, text]);
  const hasManager = Boolean(defaults?.managerId);
  if (!(offer && name && canManage) || hasManager || dismissed === name) {
    return null;
  }
  const ideas = offer.ideas.slice(0, 4);
  const line =
    offer.areas.length > 0
      ? `This touches ${ideas.join(", ")}. ${name} can run all of it for you and add a team for each part when it's needed.`
      : `${name} runs everything for you and adds teams like ${ideas.join(", ")} only when the work needs them.`;
  return (
    <section
      aria-label="Create a manager for your business"
      className={className}
    >
      <div className="bg-background flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3.5 py-3">
        <span className="bg-surface-2 text-fg-2 grid size-8 shrink-0 place-items-center rounded-lg">
          <Icon className="size-4" icon={Store01Icon} />
        </span>
        <div className="min-w-0 flex-1 basis-[260px]">
          <p className="text-sm font-medium">
            Create a manager for your business?
          </p>
          <p className="text-fg-2 text-sm">{line}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button onClick={dismiss} size="sm" variant="ghost">
            Not now
          </Button>
          <Button disabled={creating} onClick={create} size="sm">
            Create {name}
          </Button>
        </div>
      </div>
    </section>
  );
};
