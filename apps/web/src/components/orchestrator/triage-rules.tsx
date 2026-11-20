import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  BellRingIcon,
  EyeOffIcon,
  ForwardIcon,
  MessagesSquareIcon,
  PlusIcon,
  RadioTowerIcon,
  Trash2Icon,
  UserCheckIcon,
} from "lucide-react";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { AgentRole } from "#/lib/mock-agent-roles.ts";
import type {
  SignalSource,
  TriageAction,
  TriageRule,
} from "#/lib/mock-orchestrator.ts";
import { actionLabel, sourceLabel } from "#/lib/mock-orchestrator.ts";
import type { Orchestrator } from "#/lib/mock-orchestrators.ts";

/**
 * `triage`: the lead's rules for every incoming signal (open a thread, hand
 * off to a specialist, notify, ignore). `routing`: a specialist's rules for
 * when the lead hands work to it; "open thread" reads as "take it on".
 */
export type TriageRulesMode = "triage" | "routing";

const sources = Object.keys(sourceLabel) as SignalSource[];

const modeActions: Record<TriageRulesMode, TriageAction[]> = {
  triage: ["open-thread", "hand-off", "notify", "ignore"],
  routing: ["open-thread", "notify"],
};

const routingActionLabel: Record<TriageAction, string> = {
  ...actionLabel,
  "open-thread": "Take it on",
};

const labelFor = (mode: TriageRulesMode, action: TriageAction) =>
  mode === "routing" ? routingActionLabel[action] : actionLabel[action];

const actionIcon: Record<TriageAction, LucideIcon> = {
  "open-thread": MessagesSquareIcon,
  ignore: EyeOffIcon,
  notify: BellRingIcon,
  "hand-off": ForwardIcon,
};

const routingIcon: Record<TriageAction, LucideIcon> = {
  ...actionIcon,
  "open-thread": UserCheckIcon,
};

const isSource = (value: string): value is SignalSource =>
  sources.some((source) => source === value);
const isAction = (value: string): value is TriageAction =>
  Object.keys(actionLabel).some((action) => action === value);

const SourceIcon = ({ source }: { source: SignalSource }) =>
  source === "any" ? (
    <RadioTowerIcon aria-hidden="true" className="text-fg-3 size-3.5" />
  ) : (
    <IntegrationIcon name={source} size={14} />
  );

const HandOffTarget = ({ target }: { target: Orchestrator | undefined }) => {
  if (!target) {
    return <span className="text-red">to a deleted orchestrator</span>;
  }
  return (
    <span className="inline-flex items-center gap-1">
      to
      <OrchestratorAvatar orchestratorId={target.id} size={14} />
      <span className="text-foreground font-medium">{target.name}</span>
      {target.status === "paused" ? (
        <span className="text-fg-3">(paused, Handoff keeps it)</span>
      ) : null}
    </span>
  );
};

interface RuleContext {
  mode: TriageRulesMode;
  roles: AgentRole[];
  specialists: Orchestrator[];
}

const ActionChip = ({
  rule,
  context,
}: {
  context: RuleContext;
  rule: TriageRule;
}) => {
  const Icon = (context.mode === "routing" ? routingIcon : actionIcon)[
    rule.action
  ];
  const role = context.roles.find((item) => item.id === rule.assignRole);
  const target =
    rule.action === "hand-off"
      ? context.specialists.find((item) => item.id === rule.routeTo)
      : undefined;
  return (
    <span className="text-fg-2 inline-flex flex-wrap items-center gap-1.5 text-xs">
      <ArrowRightIcon aria-hidden="true" className="text-fg-4 size-3" />
      <span className="bg-background rounded-pill inline-flex h-5 items-center gap-1 border px-1.5">
        <Icon aria-hidden="true" className="text-fg-3 size-3" />
        {labelFor(context.mode, rule.action)}
      </span>
      {rule.action === "hand-off" ? <HandOffTarget target={target} /> : null}
      {role ? <span>with {role.name}</span> : null}
    </span>
  );
};

const RuleRow = ({
  rule,
  context,
  onToggle,
  onRemove,
}: {
  context: RuleContext;
  onRemove: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  rule: TriageRule;
}) => {
  const switchId = useId();
  const toggle = useCallback(
    (enabled: boolean) => onToggle(rule.id, enabled),
    [onToggle, rule.id]
  );
  const remove = useCallback(() => onRemove(rule.id), [onRemove, rule.id]);
  return (
    <li
      className={cn(
        "group border-divider flex items-start gap-3 border-t px-3.5 py-2.5 first:border-t-0",
        !rule.enabled && "[&_.rule-body]:opacity-55"
      )}
    >
      <span className="bg-background mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border">
        <SourceIcon source={rule.source} />
      </span>
      <div className="rule-body flex min-w-0 flex-1 flex-col gap-1">
        <label className="text-sm font-medium" htmlFor={switchId}>
          <span className="text-fg-3 font-normal">
            {sourceLabel[rule.source]}:{" "}
          </span>
          {rule.condition}
        </label>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <ActionChip context={context} rule={rule} />
          <span className="text-fg-3 text-xs tabular-nums">
            {rule.matches} {rule.matches === 1 ? "match" : "matches"} this week
          </span>
        </div>
      </div>
      <Button
        aria-label={`Delete rule: ${rule.condition}`}
        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100"
        onClick={remove}
        size="icon-sm"
        variant="ghost"
      >
        <Trash2Icon />
      </Button>
      <Switch
        checked={rule.enabled}
        className="mt-1.5"
        id={switchId}
        onCheckedChange={toggle}
      />
    </li>
  );
};

const NO_ROLE = "none";

const AddRuleForm = ({
  context,
  onAdd,
  onCancel,
}: {
  context: RuleContext;
  onAdd: (rule: TriageRule) => void;
  onCancel: () => void;
}) => {
  const { mode, roles, specialists } = context;
  const actions = modeActions[mode].filter(
    (item) => item !== "hand-off" || specialists.length > 0
  );
  const [source, setSource] = useState<SignalSource>("github");
  const [condition, setCondition] = useState("");
  const [action, setAction] = useState<TriageAction>("open-thread");
  const [role, setRole] = useState(roles[0]?.id ?? NO_ROLE);
  const [target, setTarget] = useState(specialists[0]?.id ?? "");
  const onSource = useCallback((value: string) => {
    if (isSource(value)) {
      setSource(value);
    }
  }, []);
  const onAction = useCallback((value: string) => {
    if (isAction(value)) {
      setAction(value);
    }
  }, []);
  const onCondition = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setCondition(event.target.value),
    []
  );
  const add = useCallback(() => {
    if (!condition.trim()) {
      toast.error("Describe when the rule should match");
      return;
    }
    const handsOff = action === "hand-off";
    onAdd({
      id: `r-${Date.now()}`,
      source,
      condition: condition.trim(),
      action,
      assignRole:
        action === "open-thread" && role !== NO_ROLE ? role : undefined,
      routeTo: handsOff ? target : undefined,
      enabled: true,
      matches: 0,
    });
  }, [action, condition, onAdd, role, source, target]);

  return (
    <div className="bg-sunken border-divider flex flex-col gap-2.5 border-t px-3.5 py-3">
      <div className="flex flex-wrap gap-2">
        <Select onValueChange={onSource} value={source}>
          <SelectTrigger
            aria-label="Signal source"
            className="w-[150px]"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {sources.map((item) => (
              <SelectItem key={item} value={item}>
                <SourceIcon source={item} />
                {sourceLabel[item]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          aria-label="Condition"
          autoFocus
          className="h-6.5 min-w-0 flex-1 basis-[220px] text-sm"
          onChange={onCondition}
          placeholder={
            mode === "routing"
              ? "e.g. Pull request touches auth or payments"
              : "e.g. Error rate above 2% on /checkout for 5 minutes"
          }
          value={condition}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-fg-3 text-xs">Then</span>
        <Select onValueChange={onAction} value={action}>
          <SelectTrigger aria-label="Action" className="w-[150px]" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {actions.map((item) => (
              <SelectItem key={item} value={item}>
                {labelFor(mode, item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {action === "hand-off" ? (
          <Select onValueChange={setTarget} value={target}>
            <SelectTrigger
              aria-label="Hand off to"
              className="w-[170px]"
              size="sm"
            >
              <SelectValue placeholder="Choose a specialist" />
            </SelectTrigger>
            <SelectContent position="popper">
              {specialists.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  <OrchestratorAvatar orchestratorId={item.id} size={14} />
                  to {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {action === "open-thread" ? (
          <Select onValueChange={setRole} value={role}>
            <SelectTrigger
              aria-label="Start with role"
              className="w-[170px]"
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value={NO_ROLE}>Let it decide</SelectItem>
              {roles.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  with {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <span className="ml-auto flex gap-1.5">
          <Button onClick={onCancel} size="sm" variant="ghost">
            Cancel
          </Button>
          <Button onClick={add} size="sm">
            Add rule
          </Button>
        </span>
      </div>
    </div>
  );
};

interface TriageRulesProps {
  mode?: TriageRulesMode;
  onChange: (rules: TriageRule[]) => void;
  /** Roles a rule can start with (the orchestrator's own team). */
  roles: AgentRole[];
  rules: TriageRule[];
  /** Hand-off targets, in triage mode. */
  specialists?: Orchestrator[];
}

export const TriageRules = ({
  rules,
  onChange,
  roles,
  specialists = [],
  mode = "triage",
}: TriageRulesProps) => {
  const [adding, setAdding] = useState(false);
  const context: RuleContext = { mode, roles, specialists };
  const toggle = useCallback(
    (id: string, enabled: boolean) =>
      onChange(
        rules.map((rule) => (rule.id === id ? { ...rule, enabled } : rule))
      ),
    [onChange, rules]
  );
  const remove = useCallback(
    (id: string) => onChange(rules.filter((rule) => rule.id !== id)),
    [onChange, rules]
  );
  const add = useCallback(
    (rule: TriageRule) => {
      onChange([...rules, rule]);
      setAdding(false);
    },
    [onChange, rules]
  );
  const startAdding = useCallback(() => setAdding(true), []);
  const stopAdding = useCallback(() => setAdding(false), []);

  return (
    <div className="overflow-hidden rounded-xl border">
      {rules.length === 0 && !adding ? (
        <p className="text-fg-3 px-3.5 py-3 text-sm">
          {mode === "routing"
            ? "No routing rules yet. Handoff only hands work here when someone asks."
            : "No rules yet. Every signal is logged and skipped."}
        </p>
      ) : null}
      <ol
        aria-label={
          mode === "routing"
            ? "Routing rules, checked in order"
            : "Triage rules, checked in order"
        }
      >
        {rules.map((rule) => (
          <RuleRow
            context={context}
            key={rule.id}
            onRemove={remove}
            onToggle={toggle}
            rule={rule}
          />
        ))}
      </ol>
      {adding ? (
        <AddRuleForm context={context} onAdd={add} onCancel={stopAdding} />
      ) : (
        <button
          className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 flex h-[34px] w-full items-center gap-1.5 border-t px-3.5 text-sm transition-colors outline-none"
          onClick={startAdding}
          type="button"
        >
          <PlusIcon aria-hidden="true" className="size-3.5" />
          Add rule
        </button>
      )}
    </div>
  );
};
