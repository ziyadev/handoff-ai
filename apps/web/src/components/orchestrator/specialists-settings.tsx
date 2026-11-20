import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowUpRightIcon, PlusIcon } from "lucide-react";
import { useCallback, useId } from "react";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { Orchestrator, RecallPolicy } from "#/lib/mock-orchestrators.ts";
import { recallPolicyLabel, weekStat } from "#/lib/mock-orchestrators.ts";

const recallPolicies = Object.keys(recallPolicyLabel) as RecallPolicy[];

const isRecallPolicy = (value: string): value is RecallPolicy =>
  recallPolicies.some((policy) => policy === value);

const SpecialistRow = ({
  specialist,
  enabled,
  onToggle,
}: {
  enabled: boolean;
  onToggle: (id: string, enabled: boolean) => void;
  specialist: Orchestrator;
}) => {
  const id = useId();
  const toggle = useCallback(
    (next: boolean) => onToggle(specialist.id, next),
    [onToggle, specialist.id]
  );
  const paused = specialist.status === "paused";
  const handOffs = Number(weekStat(specialist, "Hand-offs"));
  return (
    <li
      className={cn(
        "group border-divider flex items-center gap-3 border-t px-3.5 py-2.5 first:border-t-0",
        !enabled && "[&_.specialist-body]:opacity-55"
      )}
    >
      <OrchestratorAvatar
        className="specialist-body"
        corner
        orchestratorId={specialist.id}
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
            · {specialist.rules.length}{" "}
            {specialist.rules.length === 1 ? "rule" : "rules"} · {handOffs} this
            week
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
          <ArrowUpRightIcon />
        </Link>
      </Button>
      <Switch checked={enabled} id={id} onCheckedChange={toggle} />
    </li>
  );
};

interface SpecialistsSettingsProps {
  delegatesTo: string[];
  onDelegatesTo: (ids: string[]) => void;
  onRecallPolicy: (policy: RecallPolicy) => void;
  recallPolicy: RecallPolicy;
  specialists: Orchestrator[];
}

/** Lead only: which specialists it may hand work to, and when it recalls. */
export const SpecialistsSettings = ({
  specialists,
  delegatesTo,
  recallPolicy,
  onDelegatesTo,
  onRecallPolicy,
}: SpecialistsSettingsProps) => {
  const id = useId();
  const toggle = useCallback(
    (specialistId: string, enabled: boolean) =>
      onDelegatesTo(
        enabled
          ? [...delegatesTo, specialistId]
          : delegatesTo.filter((item) => item !== specialistId)
      ),
    [delegatesTo, onDelegatesTo]
  );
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
                enabled={delegatesTo.includes(specialist.id)}
                key={specialist.id}
                onToggle={toggle}
                specialist={specialist}
              />
            ))}
          </ul>
        )}
        <Link
          className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 flex h-[34px] w-full items-center gap-1.5 border-t px-3.5 text-sm transition-colors outline-none"
          search={{ new: true }}
          to="/orchestrators"
        >
          <PlusIcon aria-hidden="true" className="size-3.5" />
          New orchestrator
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3.5 py-3">
        <div className="min-w-0 flex-1 basis-[220px]">
          <label className="text-sm font-medium" htmlFor={`${id}-recall`}>
            Recall a hand-off when
          </label>
          <p className="text-fg-2 text-xs">
            Handoff takes the work back and finishes it with its own team.
            Anyone in the thread can also recall a specialist.
          </p>
        </div>
        <Select onValueChange={changeRecall} value={recallPolicy}>
          <SelectTrigger className="w-[230px]" id={`${id}-recall`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {recallPolicies.map((policy) => (
              <SelectItem key={policy} value={policy}>
                {recallPolicyLabel[policy]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
};
