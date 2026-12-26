import {
  RETIRED_ESCALATION_KEYS,
  recallPolicyOf,
} from "@handoff/backend/convex/budgetModel";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { orchestratorDefaultMode } from "@handoff/backend/convex/threadPermissions";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import type { RuleDraft } from "#/components/orchestrator/triage-rules.tsx";
import type { McpGrant } from "#/lib/orchestrator-mcp.ts";
import {
  isConflict,
  toastTeamError,
  useSetOrchestratorStatus,
  useSetRuleEnabled,
  useUpdateOrchestrator,
} from "#/lib/team.ts";
import type {
  EscalateTo,
  Escalation,
  OrchestratorDetail,
  OrchestratorPatch,
  RecallPolicy,
  RuleInput,
} from "#/lib/team-types.ts";

// Local draft of an orchestrator's settings page. Edits stay in the draft
// until Save, which sends only the changed fields (plus the full rule list
// when rules changed) on the revision the draft was made from. A newer
// server copy replaces a clean draft; a dirty one is kept and its save fails
// with `conflict` (toast + reset). Status and rule switches save right away.

/** Everything the page edits (status is a separate toggle). */
export interface OrchestratorDraft {
  acceptsHandoffs: boolean;
  charter: string;
  defaultPermissionMode: PermissionMode;
  escalateTo: EscalateTo;
  escalations: Escalation[];
  /** Reflect on finished threads and keep what it learned (absent: on). */
  learnFromThreads: boolean;
  /** A specialist's picked mark; the lead's is fixed (the server rejects it). */
  mark: OrchestratorDetail["mark"];
  /** MCP grants; undefined = the default (lead reads all, specialists none). */
  mcpGrants: McpGrant[] | undefined;
  modelId: string;
  name: string;
  onCallUserId: string | undefined;
  recallPolicy: RecallPolicy | undefined;
  rules: RuleDraft[];
  scope: string[];
}

export const draftFromDoc = (doc: OrchestratorDetail): OrchestratorDraft => ({
  name: doc.name,
  mark: doc.mark,
  charter: doc.charter,
  scope: doc.scope,
  defaultPermissionMode: orchestratorDefaultMode(doc),
  modelId: doc.modelId,
  escalateTo: doc.escalateTo,
  onCallUserId: doc.onCallUserId,
  // "Budget warning" is retired (budgets are gone): never shown or saved.
  escalations: doc.escalations.filter(
    (item) => !RETIRED_ESCALATION_KEYS.has(item.key)
  ),
  acceptsHandoffs: doc.acceptsHandoffs,
  learnFromThreads: doc.learnFromThreads ?? true,
  // The deprecated `over-budget` policy reads as manual (budgetModel.ts).
  recallPolicy:
    doc.recallPolicy === undefined ? undefined : recallPolicyOf(doc),
  mcpGrants: doc.mcpGrants,
  rules: doc.rules.map((rule) => ({
    key: rule._id,
    id: rule._id,
    source: rule.source,
    condition: rule.condition,
    action: rule.action,
    enabled: rule.enabled,
    assignRoleId: rule.assignRoleId,
    routeToOrchestratorId: rule.routeToOrchestratorId,
    match: rule.match,
  })),
});

/** JSON with sorted object keys, so key order never counts as a change. */
const canonical = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => a.localeCompare(b))
        )
      : item
  );

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

const ruleInput = ({
  id,
  source,
  condition,
  action,
  enabled,
  assignRoleId,
  routeToOrchestratorId,
  match,
}: RuleDraft): RuleInput => ({
  id,
  source,
  condition,
  action,
  enabled,
  assignRoleId: action === "open-thread" ? assignRoleId : undefined,
  routeToOrchestratorId:
    action === "hand-off" ? routeToOrchestratorId : undefined,
  match,
});

type PlainField = Exclude<
  keyof OrchestratorDraft,
  "mcpGrants" | "onCallUserId" | "recallPolicy" | "rules"
>;

const PLAIN_FIELDS: readonly PlainField[] = [
  "name",
  "mark",
  "charter",
  "scope",
  "defaultPermissionMode",
  "modelId",
  "escalateTo",
  "escalations",
  "acceptsHandoffs",
  "learnFromThreads",
];

/** The changed fields as an `orchestrators.update` patch (+ rules if changed). */
const changesOf = (draft: OrchestratorDraft, clean: OrchestratorDraft) => {
  const patch: Record<string, unknown> = {};
  for (const field of PLAIN_FIELDS) {
    if (!same(draft[field], clean[field])) {
      patch[field] = draft[field];
    }
  }
  if (draft.onCallUserId !== clean.onCallUserId) {
    patch.onCallUserId = draft.onCallUserId ?? null;
  }
  if (draft.recallPolicy !== clean.recallPolicy) {
    patch.recallPolicy = draft.recallPolicy ?? null;
  }
  if (!same(draft.mcpGrants, clean.mcpGrants)) {
    patch.mcpGrants = draft.mcpGrants ?? null;
  }
  const rules = same(draft.rules, clean.rules)
    ? undefined
    : draft.rules.map(ruleInput);
  return { patch: patch as OrchestratorPatch, rules };
};

interface DraftState {
  /** Our own save's revision: adopt that server copy even if dirty. */
  awaiting: number | null;
  /** The revision the draft was made on (`expectedRevision`). */
  baseRevision: number;
  /** The server copy the draft started from (what Discard goes back to). */
  clean: OrchestratorDraft;
  draft: OrchestratorDraft;
  /** Last server copy this state looked at. */
  seen: OrchestratorDetail;
}

const freshState = (doc: OrchestratorDetail): DraftState => {
  const draft = draftFromDoc(doc);
  return {
    baseRevision: doc.revision,
    clean: draft,
    draft,
    seen: doc,
    awaiting: null,
  };
};

/** Bumps the base revision when `revision` is the very next one (our write). */
const adoptRevision = (state: DraftState, revision: number): DraftState =>
  revision === state.baseRevision + 1
    ? { ...state, baseRevision: revision }
    : state;

const setRuleEnabledIn = (
  draft: OrchestratorDraft,
  key: string,
  enabled: boolean
): OrchestratorDraft => ({
  ...draft,
  rules: draft.rules.map((rule) =>
    rule.key === key ? { ...rule, enabled } : rule
  ),
});

const CONFLICT_HINT = "Your edits were reset to the latest version.";

export const useOrchestratorDraft = (saved: OrchestratorDetail) => {
  const [state, setState] = useState<DraftState>(() => freshState(saved));
  const [saving, setSaving] = useState(false);
  const update = useUpdateOrchestrator();
  const setRuleEnabled = useSetRuleEnabled();
  const setStatus = useSetOrchestratorStatus();
  const latest = useRef(saved);
  latest.current = saved;

  const dirty = !same(state.draft, state.clean);

  // A new server copy: take it when the draft is clean or it is our save.
  if (state.seen !== saved && !saving) {
    const ours = state.awaiting !== null && saved.revision >= state.awaiting;
    setState(dirty && !ours ? { ...state, seen: saved } : freshState(saved));
  }

  const reset = useCallback(() => setState(freshState(latest.current)), []);

  const set = useCallback(
    <K extends keyof OrchestratorDraft>(key: K) =>
      (value: OrchestratorDraft[K]) =>
        setState((current) => ({
          ...current,
          draft: { ...current.draft, [key]: value },
        })),
    []
  );

  const save = useCallback(async () => {
    const { draft, clean, baseRevision } = state;
    if (!draft.name.trim()) {
      toast.error("Give the orchestrator a name");
      return false;
    }
    const { patch, rules } = changesOf(
      { ...draft, name: draft.name.trim() },
      clean
    );
    setSaving(true);
    try {
      const { revision } = await update({
        id: saved._id,
        expectedRevision: baseRevision,
        patch,
        rules,
      });
      setState((current) => ({ ...current, awaiting: revision }));
      return true;
    } catch (error) {
      if (isConflict(error)) {
        toast.error("Someone else saved this orchestrator first.", {
          description: CONFLICT_HINT,
        });
        reset();
      } else {
        toastTeamError(error, "Couldn't save your changes. Try again.");
      }
      return false;
    } finally {
      setSaving(false);
    }
  }, [reset, saved._id, state, update]);

  const discard = useCallback(() => reset(), [reset]);

  const toggleRule = useCallback(
    async (key: string, enabled: boolean) => {
      const rule = state.draft.rules.find((item) => item.key === key);
      const ruleId = rule?.id;
      setState((current) => ({
        ...current,
        draft: setRuleEnabledIn(current.draft, key, enabled),
        clean: ruleId
          ? setRuleEnabledIn(current.clean, key, enabled)
          : current.clean,
      }));
      if (!(ruleId && saved.rules.some((item) => item._id === ruleId))) {
        return;
      }
      try {
        const { revision } = await setRuleEnabled(saved, ruleId, enabled);
        setState((current) => adoptRevision(current, revision));
      } catch (error) {
        if (isConflict(error)) {
          toast.error("Someone else changed these rules first.", {
            description: CONFLICT_HINT,
          });
          reset();
          return;
        }
        toastTeamError(error, "Couldn't update the rule. Try again.");
        setState((current) => ({
          ...current,
          draft: setRuleEnabledIn(current.draft, key, !enabled),
          clean: setRuleEnabledIn(current.clean, key, !enabled),
        }));
      }
    },
    [reset, saved, setRuleEnabled, state.draft.rules]
  );

  const toggleStatus = useCallback(async () => {
    const status = saved.status === "paused" ? "online" : "paused";
    try {
      const { revision } = await setStatus({ id: saved._id, status });
      setState((current) => adoptRevision(current, revision));
      toast.success(
        status === "paused" ? `Paused ${saved.name}` : `Resumed ${saved.name}`,
        {
          description:
            status === "paused"
              ? "Handoff keeps this work on its own team until you resume."
              : "Handoff can hand work to it again.",
        }
      );
    } catch (error) {
      toastTeamError(error, "Couldn't change the status. Try again.");
    }
  }, [saved._id, saved.name, saved.status, setStatus]);

  return {
    draft: state.draft,
    dirty,
    saving,
    set,
    save,
    discard,
    toggleRule,
    toggleStatus,
  };
};
