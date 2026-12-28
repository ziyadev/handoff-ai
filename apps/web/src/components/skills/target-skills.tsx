import { api } from "@handoff/backend/convex/_generated/api";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { InstallCount, SkillTile } from "#/components/skills/skill-parts.tsx";
import { SkillPicker } from "#/components/skills/skill-picker.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { InstalledSkill, SkillTargetRef } from "#/lib/skills.ts";
import {
  installedSkillsQuery,
  skillErrorMessage,
  skillsOn,
} from "#/lib/skills.ts";
import { useCanManageTeam } from "#/lib/team.ts";

// "Skills" on a role's (or orchestrator's) page: the marketplace skills it
// has, a remove button each, and a way to browse for more.

interface SkillRowProps {
  canManage: boolean;
  installId: SkillTargetRef["installId"];
  skill: InstalledSkill;
}

const SkillRow = ({ skill, installId, canManage }: SkillRowProps) => {
  const uninstall = useMutation(api.skills.uninstall);
  const [busy, setBusy] = useState(false);
  const remove = useCallback(async () => {
    setBusy(true);
    try {
      await uninstall({ installId });
      toast.success(`Removed ${skill.name}`);
    } catch (error) {
      toast.error(skillErrorMessage(error, "Couldn't remove the skill."));
      setBusy(false);
    }
  }, [installId, skill.name, uninstall]);
  return (
    <li className="border-divider flex items-center gap-3 border-t px-3.5 py-2.5 first:border-t-0">
      <SkillTile name={skill.name} size={28} />
      <Link
        className="min-w-0 flex-1 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        search={{ skill: skill.skillId }}
        to="/skills"
      >
        <span className="block truncate text-sm font-medium hover:underline">
          {skill.name}
        </span>
        <span className="text-fg-3 block truncate text-xs">
          {skill.description || skill.source}
        </span>
      </Link>
      <InstallCount className="max-sm:hidden" count={skill.installs} />
      {canManage ? (
        <Button
          aria-label={`Remove ${skill.name}`}
          disabled={busy}
          onClick={remove}
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={Cancel01Icon} />
        </Button>
      ) : null}
    </li>
  );
};

interface TargetSkillsProps {
  target: { id: string; kind: "orchestrator" | "role" };
}

export const TargetSkills = ({ target }: TargetSkillsProps) => {
  const canManage = useCanManageTeam();
  const { data } = useQuery(installedSkillsQuery);
  const rows = data === undefined ? [] : skillsOn(data, target);
  let body = (
    <div className="flex flex-col gap-2 rounded-xl border p-3.5">
      <Skeleton className="rounded-pill h-3.5 w-1/3" />
      <Skeleton className="rounded-pill h-3 w-1/2" />
    </div>
  );
  if (data !== undefined && rows.length === 0) {
    body = (
      <div className="text-fg-2 flex flex-col items-start gap-2 rounded-xl border border-dashed px-4 py-3.5 text-sm">
        <p>
          No skills yet. A skill is a procedure the agent follows when a task
          fits: add one, or write your own.
        </p>
      </div>
    );
  } else if (rows.length > 0) {
    body = (
      <ul className="bg-card rounded-xl border">
        {rows.map(({ installId, skill }) => (
          <SkillRow
            canManage={canManage}
            installId={installId}
            key={installId}
            skill={skill}
          />
        ))}
      </ul>
    );
  }
  return (
    <section aria-labelledby="target-skills" className="mt-7">
      <div className="mb-2.5 flex items-center gap-2">
        <h2 className="text-base font-semibold" id="target-skills">
          Skills
        </h2>
        {rows.length > 0 ? (
          <span className="text-fg-3 text-xs tabular-nums">{rows.length}</span>
        ) : null}
        {canManage ? (
          <span className="ml-auto">
            <SkillPicker
              {...(target.kind === "role"
                ? { roleId: target.id }
                : { orchestratorId: target.id })}
            />
          </span>
        ) : null}
      </div>
      {body}
    </section>
  );
};
