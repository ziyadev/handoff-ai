import { Add01Icon, ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { useCallback, useId } from "react";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { OrchestratorView, RecallPolicy } from "#/lib/team-types.ts";
import { recallPolicies, recallPolicyLabel } from "#/lib/team-types.ts";

const isRecallPolicy = (value: string): value is RecallPolicy =>
  recallPolicies.some((policy) => policy === value);

const SpecialistRow = ({
  specialist,
  readOnly,
  onToggle,
}: {
  onToggle: (specialist: OrchestratorView, enabled: boolean) => void;
  readOnly: boolean;
  specialist: OrchestratorView;
}) => {
  const id = useId();
  const toggle = useCallback(
    (next: boolean) => onToggle(specialist, next),
    [onToggle, specialist]
  );
  const enabled = specialist.acceptsHandoffs;
  const paused = specialist.status === "paused";
  return (
    <li
      className={cn(
        "group border-divider flex items-center gap-3 border-t px-3.5 py-2.5 first:border-t-0",
        !enabled && "[&_.specialist-body]:opacity-55"
      )}
    >
      <OrchestratorAvatar
        className="specialist-body"
        icon={specialist.icon}
        isLead={false}
        mark={specialist.mark}
        name={specialist.name}
        size={28}
      />
      <div className="specialist-body min-w-0 flex-1">
        <label className="text-sm font-medium" htmlFor={id}>
          {specialist.name}
          {paused ? (
            <span className="text-fg-3 font-normal"> · paused</span>
          ) : null}
        </label>
        <p className="text-fg-2 truncate text-xs">
          {specialist.scope.join(", ") || "No scope yet"}
          <span className="text-fg-3">
            {" "}
            · {specialist.roleCount}{" "}
            {specialist.roleCount === 1 ? "role" : "roles"}
          </span>
        </p>
      </div>
      <Button
        asChild
        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100"
        size="icon-sm"
        variant="ghost"
      >
        <Link
          aria-label={`Open ${specialist.name}`}
          params={{ orchestratorId: specialist.slug }}
          to="/orchestrators/$orchestratorId"
        >
          <Icon icon={ArrowUpRight01Icon} />
        </Link>
      </Button>
      <Switch
        checked={enabled}
        disabled={readOnly}
        id={id}
        onCheckedChange={toggle}
      />
    </li>
  );
};

interface SpecialistsSettingsProps {
  onRecallPolicy: (policy: RecallPolicy) => void;
  /** Saves `acceptsHandoffs` on that specialist right away. */
  onToggleHandoffs: (specialist: OrchestratorView, enabled: boolean) => void;
  readOnly: boolean;
  recallPolicy: RecallPolicy;
  specialists: OrchestratorView[];
}

/** Lead only: which specialists it may hand work to, and when it recalls. */
export const SpecialistsSettings = ({
  specialists,
  recallPolicy,
  readOnly,
  onToggleHandoffs,
  onRecallPolicy,
}: SpecialistsSettingsProps) => {
  const id = useId();
  const changeRecall = useCallback(
    (value: string) => {
      if (isRecallPolicy(value)) {
        onRecallPolicy(value);
      }
    },
    [onRecallPolicy]
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-xl border">
        {specialists.length === 0 ? (
          <p className="text-fg-3 px-3.5 py-3 text-sm">
            No specialists yet. Handoff does all the work itself.
          </p>
        ) : (
          <ul aria-label="Specialists Handoff can hand work to">
            {specialists.map((specialist) => (
              <SpecialistRow
                key={specialist._id}
                onToggle={onToggleHandoffs}
                readOnly={readOnly}
                specialist={specialist}
              />
            ))}
          </ul>
        )}
        {readOnly ? null : (
          <Link
            className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 flex h-[38px] w-full items-center gap-1.5 border-t px-3.5 text-sm transition-colors outline-none"
            search={{ new: true }}
            to="/settings/orchestrators"
          >
            <Icon aria-hidden="true" className="size-3.5" icon={Add01Icon} />
            New orchestrator
          </Link>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3.5 py-3">
        <div className="min-w-0 flex-1 basis-[220px]">
          <label className="text-sm font-medium" htmlFor={`${id}-recall`}>
            Recall a hand-off when
          </label>
          <p className="text-fg-2 text-xs">
            Handoff stops the specialist and its workers, then takes the work
            back with its own team. You can also ask Handoff in the thread.
          </p>
        </div>
        <Select
          disabled={readOnly}
          onValueChange={changeRecall}
          value={recallPolicy}
        >
          <SelectTrigger className="w-[230px]" id={`${id}-recall`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectGroup>
              {recallPolicies.map((policy) => (
                <SelectItem key={policy} value={policy}>
                  {recallPolicyLabel[policy]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
};
