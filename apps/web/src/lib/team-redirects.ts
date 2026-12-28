import { NEW_ROLE_ID } from "#/lib/team-types.ts";

// Agent roles and orchestrators used to live in Settings; both moved to the
// Team page (/teams). These map the old links' search params to the new
// ones so bookmarks and docs keep working:
//   ?role=<slug>         -> /teams?peek=role:<slug>
//   ?role=new&owner=<t>  -> /teams?new=agent&team=<t>
//   ?new=true            -> /teams?new=team

export interface TeamsSearch {
  new?: "agent" | "team";
  peek?: string;
  team?: string;
}

export const fromRolesSearch = (search: {
  owner?: string;
  role?: string;
}): TeamsSearch => {
  if (search.role === NEW_ROLE_ID) {
    return { new: "agent", team: search.owner };
  }
  if (search.role) {
    return { peek: `role:${search.role}` };
  }
  return {};
};

export const fromOrchestratorsSearch = (search: {
  new?: boolean;
}): TeamsSearch => (search.new ? { new: "team" } : {});
