import { api } from "@handoff/backend/convex/_generated/api";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { SkillTile } from "#/components/skills/skill-parts.tsx";
import { SkillPicker } from "#/components/skills/skill-picker.tsx";
import { ProfileSection } from "#/components/team/profile/profile-section.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { InstalledSkill, SkillTargetRef } from "#/lib/skills.ts";
import {
  installedSkillsQuery,
  skillErrorMessage,
  skillsOn,
} from "#/lib/skills.ts";

// An agent's or a team's skills as chips: the name opens the skill, ✕
// removes it at once. "Add skill" (`<SkillPicker>`) adds one in place: from
// the workspace, skills.sh, or written new.

const SkillChip = ({
  canManage,
  installId,
  skill,
}: {
  canManage: boolean;
  installId: SkillTargetRef["installId"];
  skill: InstalledSkill;
}) => {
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
    <li className="bg-background hover:border-border-strong flex h-7.5 items-center gap-1.5 rounded-md border pr-0.5 pl-1 transition-colors">
      <SkillTile name={skill.name} size={20} />
      <Link
        className="max-w-[220px] truncate rounded-sm text-sm outline-none hover:underline focus-visible:shadow-[0_0_0_2px_var(--ring)]"
        search={{ skill: skill.skillId }}
        title={skill.description || skill.name}
        to="/skills"
      >
        {skill.name}
      </Link>
      {canManage ? (
        <Button
          aria-label={`Remove ${skill.name}`}
          disabled={busy}
          onClick={remove}
          size="icon-xs"
          variant="ghost"
        >
          <Icon icon={Cancel01Icon} />
        </Button>
      ) : (
        <span className="w-1" />
      )}
    </li>
  );
};

export const SkillChips = ({
  canManage,
  target,
}: {
  canManage: boolean;
  target: { id: string; kind: "orchestrator" | "role" };
}) => {
  const { data } = useQuery(installedSkillsQuery);
  const rows = data === undefined ? [] : skillsOn(data, target);
  let body = (
    <div aria-hidden="true" className="flex gap-1.5">
      <Skeleton className="h-7.5 w-28 rounded-md" />
      <Skeleton className="h-7.5 w-20 rounded-md" />
    </div>
  );
  if (data !== undefined) {
    body =
      rows.length === 0 ? (
        <p className="text-fg-3 text-sm">
          None yet. A skill is a how-to it loads when a task fits.
        </p>
      ) : (
        <ul aria-label="Skills" className="flex flex-wrap gap-1.5">
          {rows.map(({ installId, skill }) => (
            <SkillChip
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
    <ProfileSection
      actions={
        canManage ? (
          <SkillPicker
            {...(target.kind === "role"
              ? { roleId: target.id }
              : { orchestratorId: target.id })}
            variant="ghost"
          />
        ) : null
      }
      count={rows.length > 0 ? rows.length : undefined}
      title="Skills"
    >
      {body}
    </ProfileSection>
  );
};
