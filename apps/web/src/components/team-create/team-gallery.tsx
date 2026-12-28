import type { TeamTemplateId } from "@handoff/backend/convex/teamTemplateModel";
import {
  TEAM_TEMPLATE_IDS,
  TEAM_TEMPLATES,
} from "@handoff/backend/convex/teamTemplateModel";
import { PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { useCallback } from "react";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  listNames,
  TEMPLATE_ICONS,
  templateAgentNames,
} from "#/lib/team-templates.ts";

// "Start from a team": the starter teams (backend teamTemplateModel.ts),
// each with the agents it comes with, and "Describe your own".

const TILE_CLASS =
  "bg-card hover:border-border-strong hover:bg-surface-2 focus-visible:ring-ring flex h-full w-full min-w-0 flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-60";

const TemplateTile = ({
  busy,
  disabled,
  id,
  onPick,
}: {
  busy: boolean;
  disabled: boolean;
  id: TeamTemplateId;
  onPick: (id: TeamTemplateId) => void;
}) => {
  const template = TEAM_TEMPLATES[id];
  const pick = useCallback(() => onPick(id), [id, onPick]);
  return (
    <li className="min-w-0">
      <button
        className={TILE_CLASS}
        disabled={disabled}
        onClick={pick}
        type="button"
      >
        <span className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="bg-surface-2 grid size-7 shrink-0 place-items-center rounded-lg border"
          >
            {busy ? (
              <Spinner />
            ) : (
              <Icon className="size-3.5" icon={TEMPLATE_ICONS[id]} />
            )}
          </span>
          <span className="text-sm leading-tight font-medium">
            {template.label}
          </span>
        </span>
        <span className="text-fg-2 text-xs leading-snug text-pretty">
          {template.blurb}
        </span>
        <span className="text-fg-3 mt-auto text-xs leading-snug">
          {listNames(templateAgentNames(id))}
        </span>
      </button>
    </li>
  );
};

export const TeamGallery = ({
  creating,
  onDescribe,
  onPick,
}: {
  /** The tile being created, if any (the others wait). */
  creating: TeamTemplateId | null;
  onDescribe: () => void;
  onPick: (id: TeamTemplateId) => void;
}) => (
  <ul
    aria-label="Starter teams"
    className="grid grid-cols-2 gap-2 max-sm:grid-cols-1"
  >
    {TEAM_TEMPLATE_IDS.map((id) => (
      <TemplateTile
        busy={creating === id}
        disabled={creating !== null}
        id={id}
        key={id}
        onPick={onPick}
      />
    ))}
    <li className="min-w-0">
      <button
        className={`${TILE_CLASS} border-dashed`}
        disabled={creating !== null}
        onClick={onDescribe}
        type="button"
      >
        <span className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="bg-surface-2 grid size-7 shrink-0 place-items-center rounded-lg border"
          >
            <Icon className="size-3.5" icon={PencilEdit02Icon} />
          </span>
          <span className="text-sm leading-tight font-medium">
            Something else
          </span>
        </span>
        <span className="text-fg-2 text-xs leading-snug text-pretty">
          Describe the job in a sentence and Handoff drafts the team.
        </span>
      </button>
    </li>
  </ul>
);
