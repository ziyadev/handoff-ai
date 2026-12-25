import { ArrowDown01Icon, Settings02Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { ProviderIcon } from "#/components/brand-icons/brand-icon.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { orchestratorModelsQuery } from "#/lib/threads.ts";

// Which model Handoff (the lead orchestrator) thinks with in this chat, in
// the composer's docked footer strip (sized like the permission-mode picker). The
// desktop app lists the Claude / ChatGPT / Google subscription models signed in on
// this computer; "Handoff's default" follows the lead's own setting.

/** The brand mark of a model id ("openai-codex/gpt-6.2-sol" -> openai). */
const brandOf = (modelId: string): string => {
  const vendor = modelId.split("/")[0] ?? "";
  if (vendor.startsWith("openai")) {
    return "openai";
  }
  if (vendor === "z-ai") {
    return "zai";
  }
  if (vendor.startsWith("google")) {
    return "google";
  }
  return vendor;
};

/** Radio value for "follow the lead's model". */
const FOLLOW_LEAD = "__lead__";

const EMPTY: never[] = [];

interface ChatModelPickerProps {
  /** The lead's configured model (what "default" means). */
  leadModelId: string | null | undefined;
  /** A model id, or null to follow the lead again. */
  onChange: (modelId: string | null) => void;
  /** The chat's pick; null/undefined = follows the lead. */
  value: string | null | undefined;
}

export const ChatModelPicker = ({
  leadModelId,
  onChange,
  value,
}: ChatModelPickerProps) => {
  const { data: models = EMPTY } = useQuery(orchestratorModelsQuery);
  const effectiveId = value ?? leadModelId ?? undefined;
  const current = useMemo(
    () => models.find((model) => model.id === effectiveId),
    [effectiveId, models]
  );
  const leadModel = models.find((model) => model.id === leadModelId);
  const change = (next: string) => onChange(next === FOLLOW_LEAD ? null : next);

  if (models.length === 0) {
    return null;
  }
  const label = current?.label ?? "Handoff's model";
  const via = IS_DESKTOP
    ? "Runs on your AI subscription on this computer."
    : "Runs through the workspace's model provider.";

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              aria-label={`Model: ${label}`}
              className="text-fg-2 hover:text-foreground hover:bg-surface-2 data-[state=open]:bg-surface-2 inline-flex h-6 max-w-[180px] min-w-0 items-center gap-1 rounded-md px-1.5 text-xs outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
              data-slot="composer-model"
              type="button"
            >
              {current ? (
                <ProviderIcon provider={brandOf(current.id)} size={13} />
              ) : null}
              <span className="truncate">{label}</span>
              <Icon
                className="text-fg-4 size-3 shrink-0"
                icon={ArrowDown01Icon}
              />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>
          The model Handoff thinks with in this chat
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        className="w-[280px] max-w-[calc(100vw-16px)]"
        collisionPadding={8}
        side="top"
      >
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span>Handoff thinks with</span>
          <span className="text-fg-3 text-xs font-normal">{via}</span>
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          onValueChange={change}
          value={value ? value : FOLLOW_LEAD}
        >
          <DropdownMenuRadioItem value={FOLLOW_LEAD}>
            <span className="flex min-w-0 flex-col">
              <span>Handoff's default</span>
              <span className="text-fg-3 text-xs">
                {leadModel?.label ?? "The lead's model"}
              </span>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {models.map((model) => (
            <DropdownMenuRadioItem key={model.id} value={model.id}>
              <ProviderIcon provider={brandOf(model.id)} size={14} />
              <span className="min-w-0 flex-1 truncate">{model.label}</span>
              <span className="text-fg-3 shrink-0 text-xs">
                {model.provider.replace(" subscription", "")}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link
            to={
              IS_DESKTOP
                ? "/settings/ai-subscription"
                : "/settings/orchestrators"
            }
          >
            <Icon icon={Settings02Icon} />
            Model settings…
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
