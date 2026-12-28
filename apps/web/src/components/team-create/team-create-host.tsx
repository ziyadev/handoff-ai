import { NewAgentDialog } from "#/components/team-create/new-agent-dialog.tsx";
import { NewTeamDialog } from "#/components/team-create/new-team-dialog.tsx";
import { closeTeamCreate, useTeamCreate } from "#/lib/team-create.ts";

// Renders whichever create dialog lib/team-create.ts has open. Mounted once
// in the app layout, so `openNewTeam()` / `openNewAgent()` work anywhere.

const onOpenChange = (open: boolean) => {
  if (!open) {
    closeTeamCreate();
  }
};

export const TeamCreateHost = () => {
  const state = useTeamCreate();
  if (state.kind === "team") {
    return (
      <NewTeamDialog
        description={state.description}
        onOpenChange={onOpenChange}
        open
        tab={state.tab}
      />
    );
  }
  if (state.kind === "agent") {
    return (
      <NewAgentDialog
        onOpenChange={onOpenChange}
        open
        {...(state.teamSlug ? { teamSlug: state.teamSlug } : {})}
      />
    );
  }
  return null;
};
