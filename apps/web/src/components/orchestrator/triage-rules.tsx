import {
  Add01Icon,
  ArrowDown02Icon,
  ArrowRight02Icon,
  ArrowTurnForwardIcon,
  ArrowUp02Icon,
  CellularNetworkIcon,
  Delete02Icon,
  Edit02Icon,
  MessageMultiple01Icon,
  Notification01Icon,
  UserCheck01Icon,
  ViewOffSlashIcon,
  WebhookIcon,
} from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ChangeEvent } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import type { ClauseDraft } from "#/components/orchestrator/rule-conditions.tsx";
import {
  ConditionChips,
  clauseDrafts,
  matchFromDrafts,
  RuleConditions,
} from "#/components/orchestrator/rule-conditions.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type {
  AgentRoleId,
  AgentRoleView,
  OrchestratorId,
  OrchestratorView,
  RuleAction,
  RuleId,
  RuleMatch,
  SignalSource,
} from "#/lib/team-types.ts";
import {
  actionLabel,
  ruleActions,
  signalSources,
  sourceLabel,
} from "#/lib/team-types.ts";

/**
 * `triage`: the lead's rules for every incoming signal (open a thread, hand
 * off to a specialist, notify, ignore). `routing`: a specialist's rules for
 * when the lead hands work to it; "open thread" reads as "take it on".
 */
export type TriageRulesMode = "triage" | "routing";

/** A rule being edited. `id` is set once it exists on the server. */
export interface RuleDraft {
  action: RuleAction;
  assignRoleId?: AgentRoleId;
  condition: string;
  enabled: boolean;
  id?: RuleId;
  /** Stable React key (the id, or a temporary one for new rules). */
  key: string;
  /** Conditions checked at ingest; without them the rule never auto-matches. */
  match?: RuleMatch;
  routeToOrchestratorId?: OrchestratorId;
  source: SignalSource;
}

const CONDITION_MAX = 500;

const modeActions: Record<TriageRulesMode, RuleAction[]> = {
  triage: ["open-thread", "hand-off", "notify", "ignore"],
  routing: ["open-thread", "notify", "ignore"],
};

const routingActionLabel: Record<RuleAction, string> = {
  ...actionLabel,
  "open-thread": "Take it on",
};

const labelFor = (mode: TriageRulesMode, action: RuleAction) =>
  mode === "routing" ? routingActionLabel[action] : actionLabel[action];

const actionIcon: Record<RuleAction, AppIcon> = {
  "open-thread": MessageMultiple01Icon,
  ignore: ViewOffSlashIcon,
  notify: Notification01Icon,
  "hand-off": ArrowTurnForwardIcon,
};

const routingIcon: Record<RuleAction, AppIcon> = {
  ...actionIcon,
  "open-thread": UserCheck01Icon,
};

const isSource = (value: string): value is SignalSource =>
  signalSources.some((source) => source === value);
const isAction = (value: string): value is RuleAction =>
  ruleActions.some((action) => action === value);

/**
 * Sources offered for a new rule. The desktop app has no GitHub and no
 * public URL for incoming webhooks, so those two are left out there.
 */
const pickableSources: readonly SignalSource[] = IS_DESKTOP
  ? signalSources.filter((item) => item !== "github" && item !== "webhook")
  : signalSources;

const ROUTING_EXAMPLE = IS_DESKTOP
  ? "e.g. The task touches auth or payments"
  : "e.g. Pull request touches auth or payments";

const ROW_ACTION =
  "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100";

const SourceIcon = ({ source }: { source: SignalSource }) => {
  if (source === "any") {
    return (
      <Icon
        aria-hidden="true"
        className="text-fg-3 size-3.5"
        icon={CellularNetworkIcon}
      />
    );
  }
  if (source === "webhook") {
    return (
      <Icon
        aria-hidden="true"
        className="text-fg-2 size-3.5"
        icon={WebhookIcon}
      />
    );
  }
  return <IntegrationIcon name={source} size={14} />;
};

const HandOffTarget = ({
  target,
}: {
  target: OrchestratorView | undefined;
}) => {
  if (!target) {
    return <span className="text-red">to an archived orchestrator</span>;
  }
  return (
    <span className="inline-flex items-center gap-1">
      to
      <OrchestratorAvatar
        icon={target.icon}
        isLead={target.isLead}
        mark={target.mark}
        name={target.name}
        size={14}
      />
      <span className="text-foreground font-medium">{target.name}</span>
      {target.status === "paused" ? (
        <span className="text-fg-3">(paused, Handoff keeps it)</span>
      ) : null}
    </span>
  );
};

interface RuleContext {
  mode: TriageRulesMode;
  readOnly: boolean;
  roles: AgentRoleView[];
  /** Hand-off targets (other specialists). */
  targets: OrchestratorView[];
}

const ActionChip = ({
  rule,
  context,
}: {
  context: RuleContext;
  rule: RuleDraft;
}) => {
  const actionGlyph = (context.mode === "routing" ? routingIcon : actionIcon)[
    rule.action
  ];
  const role =
    rule.action === "open-thread"
      ? context.roles.find((item) => item._id === rule.assignRoleId)
      : undefined;
  const target =
    rule.action === "hand-off"
      ? context.targets.find((item) => item._id === rule.routeToOrchestratorId)
      : undefined;
  return (
    <span className="text-fg-2 inline-flex flex-wrap items-center gap-1.5 text-xs">
      <Icon
        aria-hidden="true"
        className="text-fg-4 size-3"
        icon={ArrowRight02Icon}
      />
      <span className="bg-background rounded-pill inline-flex h-5 items-center gap-1 border px-1.5">
        <Icon className="text-fg-3 size-3" icon={actionGlyph} />
        {labelFor(context.mode, rule.action)}
      </span>
      {rule.action === "hand-off" ? <HandOffTarget target={target} /> : null}
      {role ? <span>with {role.name}</span> : null}
    </span>
  );
};

interface RowHandlers {
  onEdit: (key: string) => void;
  onMove: (key: string, offset: -1 | 1) => void;
  onRemove: (key: string) => void;
  onToggle: (key: string, enabled: boolean) => void;
}

const RuleControls = ({
  rule,
  index,
  count,
  handlers,
}: {
  count: number;
  handlers: RowHandlers;
  index: number;
  rule: RuleDraft;
}) => {
  const up = useCallback(
    () => handlers.onMove(rule.key, -1),
    [handlers, rule.key]
  );
  const down = useCallback(
    () => handlers.onMove(rule.key, 1),
    [handlers, rule.key]
  );
  const edit = useCallback(
    () => handlers.onEdit(rule.key),
    [handlers, rule.key]
  );
  const remove = useCallback(
    () => handlers.onRemove(rule.key),
    [handlers, rule.key]
  );
  return (
    <span className="flex">
      <Button
        aria-label={`Move up: ${rule.condition}`}
        className={ROW_ACTION}
        disabled={index === 0}
        onClick={up}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={ArrowUp02Icon} />
      </Button>
      <Button
        aria-label={`Move down: ${rule.condition}`}
        className={ROW_ACTION}
        disabled={index === count - 1}
        onClick={down}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={ArrowDown02Icon} />
      </Button>
      <Button
        aria-label={`Edit rule: ${rule.condition}`}
        className={ROW_ACTION}
        onClick={edit}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={Edit02Icon} />
      </Button>
      <Button
        aria-label={`Delete rule: ${rule.condition}`}
        className={ROW_ACTION}
        onClick={remove}
        size="icon-sm"
        variant="ghost"
      >
        <Icon icon={Delete02Icon} />
      </Button>
    </span>
  );
};

const RuleRow = ({
  rule,
  index,
  count,
  context,
  handlers,
}: {
  context: RuleContext;
  count: number;
  handlers: RowHandlers;
  index: number;
  rule: RuleDraft;
}) => {
  const switchId = useId();
  const { onToggle } = handlers;
  const toggle = useCallback(
    (enabled: boolean) => onToggle(rule.key, enabled),
    [onToggle, rule.key]
  );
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
        <ConditionChips match={rule.match} />
        <ActionChip context={context} rule={rule} />
      </div>
      {context.readOnly ? null : (
        <RuleControls
          count={count}
          handlers={handlers}
          index={index}
          rule={rule}
        />
      )}
      <Switch
        checked={rule.enabled}
        className="mt-1.5"
        disabled={context.readOnly}
        id={switchId}
        onCheckedChange={toggle}
      />
    </li>
  );
};

const NO_ROLE = "none";

type RuleFields = Omit<RuleDraft, "enabled" | "id" | "key">;

/** Shared by "Add rule" and editing a rule in place. */
const RuleForm = ({
  context,
  initial,
  submitLabel,
  onSave,
  onCancel,
}: {
  context: RuleContext;
  initial?: RuleFields;
  onCancel: () => void;
  onSave: (fields: RuleFields) => void;
  submitLabel: string;
}) => {
  const { mode, roles, targets } = context;
  const actions = modeActions[mode].filter(
    (item) =>
      item !== "hand-off" || targets.length > 0 || initial?.action === item
  );
  if (initial && !actions.includes(initial.action)) {
    actions.push(initial.action);
  }
  const [source, setSource] = useState<SignalSource>(
    initial?.source ?? (IS_DESKTOP ? "any" : "github")
  );
  const [condition, setCondition] = useState(initial?.condition ?? "");
  const [action, setAction] = useState<RuleAction>(
    initial?.action ?? "open-thread"
  );
  const [role, setRole] = useState<string>(
    initial ? (initial.assignRoleId ?? NO_ROLE) : (roles[0]?._id ?? NO_ROLE)
  );
  const [target, setTarget] = useState<string>(
    initial?.routeToOrchestratorId ?? targets[0]?._id ?? ""
  );
  const [clauses, setClauses] = useState<ClauseDraft[]>(() =>
    clauseDrafts(initial?.match)
  );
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
  const save = useCallback(() => {
    if (!condition.trim()) {
      toast.error("Describe when the rule should match");
      return;
    }
    const assignRole = roles.find((item) => item._id === role);
    const routeTo = targets.find((item) => item._id === target);
    if (action === "hand-off" && !routeTo) {
      toast.error("Pick the specialist to hand off to");
      return;
    }
    const conditions = matchFromDrafts(clauses);
    if ("error" in conditions) {
      toast.error(conditions.error);
      return;
    }
    onSave({
      match: conditions.match,
      source,
      condition: condition.trim(),
      action,
      assignRoleId:
        action === "open-thread" && assignRole ? assignRole._id : undefined,
      routeToOrchestratorId:
        action === "hand-off" && routeTo ? routeTo._id : undefined,
    });
  }, [
    action,
    clauses,
    condition,
    onSave,
    role,
    roles,
    source,
    target,
    targets,
  ]);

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
            <SelectGroup>
              {(pickableSources.includes(source)
                ? pickableSources
                : [...pickableSources, source]
              ).map((item) => (
                <SelectItem key={item} value={item}>
                  <SourceIcon source={item} />
                  {sourceLabel[item]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Input
          aria-label="Condition"
          autoFocus
          className="h-6.5 min-w-0 flex-1 basis-[220px] text-sm"
          maxLength={CONDITION_MAX}
          onChange={onCondition}
          placeholder={
            mode === "routing"
              ? ROUTING_EXAMPLE
              : "e.g. Error rate above 2% on /checkout for 5 minutes"
          }
          value={condition}
        />
      </div>
      <RuleConditions drafts={clauses} onChange={setClauses} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-fg-3 text-xs">Then</span>
        <Select onValueChange={onAction} value={action}>
          <SelectTrigger aria-label="Action" className="w-[150px]" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectGroup>
              {actions.map((item) => (
                <SelectItem key={item} value={item}>
                  {labelFor(mode, item)}
                </SelectItem>
              ))}
            </SelectGroup>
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
              <SelectGroup>
                {targets.map((item) => (
                  <SelectItem key={item._id} value={item._id}>
                    <OrchestratorAvatar
                      icon={item.icon}
                      isLead={item.isLead}
                      mark={item.mark}
                      name={item.name}
                      size={14}
                    />
                    to {item.name}
                  </SelectItem>
                ))}
              </SelectGroup>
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
              <SelectGroup>
                <SelectItem value={NO_ROLE}>Let it decide</SelectItem>
                {roles.map((item) => (
                  <SelectItem key={item._id} value={item._id}>
                    with {item.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : null}
        <span className="ml-auto flex gap-1.5">
          <Button onClick={onCancel} size="sm" variant="ghost">
            Cancel
          </Button>
          <Button onClick={save} size="sm">
            {submitLabel}
          </Button>
        </span>
      </div>
    </div>
  );
};

/** The page's draft state, so unsaved rule edits can be saved in place. */
export interface UnsavedBar {
  dirty: boolean;
  onDiscard: () => void;
  onSave: () => void;
  saving: boolean;
}

const UnsavedRulesBar = ({ dirty, saving, onSave, onDiscard }: UnsavedBar) => (
  <div
    className="bg-card shadow-pop sticky bottom-3 z-10 mt-2 flex flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2"
    role="status"
  >
    <span className="text-foreground text-sm font-medium">Unsaved changes</span>
    <span className="text-fg-3 min-w-0 flex-1 text-sm">
      Rules apply to new signals once saved.
    </span>
    <Button disabled={saving} onClick={onDiscard} size="sm" variant="ghost">
      Discard
    </Button>
    <Button disabled={!dirty || saving} onClick={onSave} size="sm">
      {saving ? "Saving…" : "Save changes"}
    </Button>
  </div>
);

interface TriageRulesProps {
  mode?: TriageRulesMode;
  onChange: (rules: RuleDraft[]) => void;
  /** Enabling or disabling one rule (saved right away when it exists). */
  onToggle: (key: string, enabled: boolean) => void;
  readOnly?: boolean;
  /** Roles a rule can start with (the orchestrator's own team). */
  roles: AgentRoleView[];
  rules: RuleDraft[];
  /** Hand-off targets: other specialists. */
  targets?: OrchestratorView[];
  /** Draft state: shows a sticky "Unsaved changes" bar when dirty. */
  unsaved?: UnsavedBar;
}

let nextTempKey = 0;
const tempKey = () => {
  nextTempKey += 1;
  return `new-${nextTempKey}`;
};

export const TriageRules = ({
  rules,
  onChange,
  onToggle,
  roles,
  targets = [],
  mode = "triage",
  readOnly = false,
  unsaved,
}: TriageRulesProps) => {
  const [adding, setAdding] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const context: RuleContext = { mode, readOnly, roles, targets };
  const remove = useCallback(
    (key: string) => onChange(rules.filter((rule) => rule.key !== key)),
    [onChange, rules]
  );
  const move = useCallback(
    (key: string, offset: -1 | 1) => {
      const from = rules.findIndex((item) => item.key === key);
      const to = from + offset;
      if (from < 0 || to < 0 || to >= rules.length) {
        return;
      }
      const next = [...rules];
      const [moved] = next.splice(from, 1);
      if (moved) {
        next.splice(to, 0, moved);
      }
      onChange(next);
    },
    [onChange, rules]
  );
  const add = useCallback(
    (fields: RuleFields) => {
      onChange([...rules, { ...fields, key: tempKey(), enabled: true }]);
      setAdding(false);
    },
    [onChange, rules]
  );
  const saveEdit = useCallback(
    (fields: RuleFields) => {
      onChange(
        rules.map((rule) =>
          rule.key === editingKey ? { ...rule, ...fields } : rule
        )
      );
      setEditingKey(null);
    },
    [editingKey, onChange, rules]
  );
  const startEditing = useCallback((key: string) => {
    setEditingKey(key);
    setAdding(false);
  }, []);
  const stopEditing = useCallback(() => setEditingKey(null), []);
  const startAdding = useCallback(() => {
    setAdding(true);
    setEditingKey(null);
  }, []);
  const stopAdding = useCallback(() => setAdding(false), []);
  const handlers: RowHandlers = {
    onEdit: startEditing,
    onMove: move,
    onRemove: remove,
    onToggle,
  };

  return (
    <div>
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
          {rules.map((rule, index) =>
            rule.key === editingKey ? (
              <li
                className="border-divider border-t first:border-t-0 [&>div]:border-t-0"
                key={rule.key}
              >
                <RuleForm
                  context={context}
                  initial={rule}
                  onCancel={stopEditing}
                  onSave={saveEdit}
                  submitLabel="Done"
                />
              </li>
            ) : (
              <RuleRow
                context={context}
                count={rules.length}
                handlers={handlers}
                index={index}
                key={rule.key}
                rule={rule}
              />
            )
          )}
        </ol>
        {readOnly ? null : (
          <AddRuleFooter
            adding={adding}
            context={context}
            onAdd={add}
            onCancel={stopAdding}
            onStart={startAdding}
          />
        )}
      </div>
      {unsaved?.dirty && !readOnly ? <UnsavedRulesBar {...unsaved} /> : null}
    </div>
  );
};

const AddRuleFooter = ({
  adding,
  context,
  onAdd,
  onCancel,
  onStart,
}: {
  adding: boolean;
  context: RuleContext;
  onAdd: (fields: RuleFields) => void;
  onCancel: () => void;
  onStart: () => void;
}) =>
  adding ? (
    <RuleForm
      context={context}
      onCancel={onCancel}
      onSave={onAdd}
      submitLabel="Add rule"
    />
  ) : (
    <button
      className="border-divider text-fg-3 hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 flex h-[38px] w-full items-center gap-1.5 border-t px-3.5 text-sm transition-colors outline-none"
      onClick={onStart}
      type="button"
    >
      <Icon aria-hidden="true" className="size-3.5" icon={Add01Icon} />
      Add rule
    </button>
  );
