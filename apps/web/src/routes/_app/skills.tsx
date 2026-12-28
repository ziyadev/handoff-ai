import { api } from "@handoff/backend/convex/_generated/api";
import { SKILL_CATEGORIES } from "@handoff/backend/convex/skillModel";
import {
  Add01Icon,
  Alert02Icon,
  Search01Icon,
  SparklesIcon,
  WifiDisconnected01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useAction } from "convex/react";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import { NewSkillDialog } from "#/components/skills/new-skill-dialog.tsx";
import {
  SkillCard,
  SkillGridSkeleton,
} from "#/components/skills/skill-parts.tsx";
import { SkillSheet } from "#/components/skills/skill-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Tabs, TabsList, TabsTrigger } from "#/components/ui/tabs.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import { prefetch } from "#/lib/route-data.ts";
import { choiceParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import type {
  CatalogSkill,
  InstalledSkill,
  SkillCategoryId,
  SkillOwner,
} from "#/lib/skills.ts";
import {
  installedSkillsQuery,
  isOfflineError,
  MIN_SEARCH_LENGTH,
  ownerTarget,
  parseSkillFor,
  skillErrorMessage,
  skillErrorTitle,
  useSkillCatalog,
  useSkillDescriptions,
} from "#/lib/skills.ts";
import {
  agentRolesQuery,
  orchestratorsQuery,
  useCanManageTeam,
} from "#/lib/team.ts";

// Skills (docs/skills-marketplace.md): "Yours" lists the workspace's skills
// (written here or added from skills.sh) and who uses each; "Discover" browses
// the skills.sh catalog by job or search. A detail drawer adds a skill to
// agents. Opened from an agent (`?for=`), a bar names the agent and every
// card adds to it in one click.

const CATEGORY_IDS = SKILL_CATEGORIES.map((category) => category.id);
const TAB_IDS = ["discover", "yours"] as const;
type TabId = (typeof TAB_IDS)[number];
const DEFAULT_CATEGORY: SkillCategoryId = "popular";
const PAGE_QUERIES = [
  installedSkillsQuery,
  agentRolesQuery,
  orchestratorsQuery,
];

export const Route = createFileRoute("/_app/skills")({
  // `?q=` searches, `?category=` browses, `?skill=<owner/repo/slug>` opens one.
  // `?tab=yours` shows the workspace's skills; `?for=role:<id>` (from an
  // agent's "Browse all") makes every card a one-click "Add" for that agent.
  validateSearch: searchParams({
    q: textParam,
    category: choiceParam(CATEGORY_IDS),
    skill: textParam,
    tab: choiceParam(TAB_IDS),
    for: textParam,
  }),
  head: () => ({ meta: seo({ title: "Skills" }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: SkillsPage,
});

const categoryLabelOf = (id: SkillCategoryId): string =>
  SKILL_CATEGORIES.find((item) => item.id === id)?.label ?? "Popular";

/** Cards opened this session, by id (the URL keeps only the id). */
const opened = new Map<string, CatalogSkill>();

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3";

const asCatalog = (skill: InstalledSkill): CatalogSkill => ({
  id: skill.skillId,
  source: skill.source,
  slug: skill.skillId.split("/").at(-1) ?? skill.dirName,
  name: skill.name,
  installs: skill.installs,
});

/** A deep link names only the id: enough to open the drawer. */
const fromId = (id: string): CatalogSkill => {
  const parts = id.split("/");
  return {
    id,
    source: parts.slice(0, 2).join("/"),
    slug: parts.at(-1) ?? id,
    name: parts.at(-1) ?? id,
    installs: 0,
  };
};

const SectionHeading = ({
  children,
  count,
}: {
  children: ReactNode;
  count?: number;
}) => (
  <div className="mb-2.5 flex items-center gap-2">
    <h2 className="text-base font-semibold">{children}</h2>
    {count === undefined ? null : (
      <span className="text-fg-3 text-xs tabular-nums">{count}</span>
    )}
  </div>
);

interface CatalogProps {
  /** The one-click "Add" for a card (adding to an agent). */
  action?: (skill: CatalogSkill) => ReactNode;
  category: SkillCategoryId;
  installedOn: (id: string) => number;
  onOpen: (skill: CatalogSkill) => void;
  search: string;
}

const Catalog = ({
  action,
  category,
  search,
  installedOn,
  onOpen,
}: CatalogProps) => {
  const { data, error, isPending, refetch } = useSkillCatalog(category, search);
  const describe = useSkillDescriptions((data ?? []).map((skill) => skill.id));
  const retry = useCallback(() => refetch(), [refetch]);
  if (isPending) {
    return <SkillGridSkeleton />;
  }
  if (error) {
    const offline = isOfflineError(error);
    return (
      <EmptyState
        description={skillErrorMessage(
          error,
          "The skills.sh catalog didn't answer."
        )}
        icon={offline ? WifiDisconnected01Icon : Alert02Icon}
        title={skillErrorTitle(error, "Couldn't load skills")}
        tone="error"
      >
        <Button onClick={retry} size="sm" variant="secondary">
          Try again
        </Button>
      </EmptyState>
    );
  }
  if (data.length === 0) {
    return (
      <EmptyState
        description="Try another word, like the tool or framework you use."
        icon={Search01Icon}
        title="No skills found"
      />
    );
  }
  return (
    <div className={GRID}>
      {data.map((skill) => (
        <SkillCard
          action={action?.(skill)}
          description={describe(skill.id)}
          installedOn={installedOn(skill.id)}
          key={skill.id}
          onOpen={onOpen}
          skill={skill}
        />
      ))}
    </div>
  );
};

const useAgentName = (owner: SkillOwner | null): string => {
  const { data: roles = [] } = useQuery(agentRolesQuery);
  const { data: orchestrators = [] } = useQuery(orchestratorsQuery);
  if (!owner) {
    return "";
  }
  const { kind, id } = ownerTarget(owner);
  const rows = kind === "role" ? roles : orchestrators;
  return rows.find((row) => row._id === id)?.name ?? "the agent";
};

/** "Adding to Reply Writer": sticky while the page adds to one agent. */
const ForAgentBar = ({
  onClear,
  owner,
}: {
  onClear: () => void;
  owner: SkillOwner;
}) => {
  const name = useAgentName(owner);
  return (
    <div className="bg-brand-soft sticky top-0 z-20 mb-4 flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm">
      <Icon className="text-brand size-4" icon={SparklesIcon} />
      <span className="min-w-0 flex-1">
        Adding to <span className="font-medium">{name}</span>. Add puts a skill
        on it right away.
      </span>
      <Button onClick={onClear} size="sm" variant="ghost">
        Done
      </Button>
    </div>
  );
};

const AddButton = ({
  has,
  owner,
  skill,
}: {
  has: boolean;
  owner: SkillOwner;
  skill: CatalogSkill;
}) => {
  const addSkill = useAction(api.agentFiles.addSkill);
  const name = useAgentName(owner);
  const [busy, setBusy] = useState(false);
  const add = useCallback(async () => {
    setBusy(true);
    try {
      await addSkill({
        ...ownerTarget(owner),
        skill: skill.id,
        name: skill.name,
        installs: skill.installs,
      });
      toast.success(`Added ${skill.name} to ${name}`);
    } catch (error) {
      toast.error(skillErrorMessage(error, `Couldn't add ${skill.name}.`));
    } finally {
      setBusy(false);
    }
  }, [addSkill, name, owner, skill]);
  if (has) {
    return <span className="text-fg-3 text-xs">On {name}</span>;
  }
  return (
    <Button disabled={busy} onClick={add} size="sm" variant="secondary">
      {busy ? "Adding…" : "Add"}
    </Button>
  );
};

/** One-click "Add" per card while the page is for an agent. */
const useAddAction = (
  owner: SkillOwner | null,
  installed: readonly InstalledSkill[]
): ((skill: CatalogSkill) => ReactNode) | undefined => {
  const canManage = useCanManageTeam();
  if (!(owner && canManage)) {
    return;
  }
  const target = ownerTarget(owner);
  return (skill) => {
    const has = installed.some(
      (item) =>
        item.skillId === skill.id &&
        item.targets.some(
          (row) => row.kind === target.kind && row.id === target.id
        )
    );
    return <AddButton has={has} owner={owner} skill={skill} />;
  };
};

const YourSkills = ({
  action,
  installed,
  onOpen,
  onWrite,
}: {
  action?: (skill: CatalogSkill) => ReactNode;
  installed: readonly InstalledSkill[];
  onOpen: (skill: CatalogSkill) => void;
  onWrite: () => void;
}) => {
  if (installed.length === 0) {
    return (
      <EmptyState
        description="Write the way your team does a job (a refund reply, a weekly report, a video edit) and your agents follow it. Or add one from the community in Discover."
        icon={SparklesIcon}
        title="No skills yet"
      >
        <Button onClick={onWrite} size="sm">
          Write a skill
        </Button>
      </EmptyState>
    );
  }
  return (
    <div className={GRID}>
      {installed.map((skill) => {
        const card = asCatalog(skill);
        return (
          <SkillCard
            action={action?.(card)}
            description={skill.description}
            installedOn={skill.targets.length}
            key={skill._id}
            onOpen={onOpen}
            skill={card}
          />
        );
      })}
    </div>
  );
};

function SkillsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: installed = [] } = useQuery(installedSkillsQuery);
  const query = search.q ?? "";
  const category = search.category ?? DEFAULT_CATEGORY;
  const searching = query.trim().length >= MIN_SEARCH_LENGTH;

  const counts = useMemo(
    () =>
      new Map(installed.map((skill) => [skill.skillId, skill.targets.length])),
    [installed]
  );
  const installedOn = useCallback(
    (id: string) => counts.get(id) ?? 0,
    [counts]
  );
  const open = useMemo(() => {
    if (!search.skill) {
      return;
    }
    const mine = installed.find((skill) => skill.skillId === search.skill);
    return mine ? asCatalog(mine) : undefined;
  }, [installed, search.skill]);

  const onQuery = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const q = event.target.value;
      navigate({
        search: (prev) => ({ ...prev, q: q || undefined }),
        replace: true,
      });
    },
    [navigate]
  );
  const onCategory = useCallback(
    (value: string) => {
      if (!value) {
        return;
      }
      navigate({
        search: (prev) => ({
          ...prev,
          category:
            value === DEFAULT_CATEGORY ? undefined : (value as SkillCategoryId),
        }),
        replace: true,
      });
    },
    [navigate]
  );
  // The opened card's data, so its name and installs show at once.
  const openSkill = useCallback(
    (skill: CatalogSkill) => {
      opened.set(skill.id, skill);
      navigate({ search: (prev) => ({ ...prev, skill: skill.id }) });
    },
    [navigate]
  );
  const close = useCallback(() => {
    navigate({ search: (prev) => ({ ...prev, skill: undefined }) });
  }, [navigate]);
  const shown = search.skill
    ? (opened.get(search.skill) ?? open ?? fromId(search.skill))
    : undefined;
  const trimmed = query.trim();
  const heading = searching
    ? `Results for “${trimmed}”`
    : categoryLabelOf(category);

  const tab: TabId =
    search.tab ?? (installed.length > 0 ? "yours" : "discover");
  const onTab = useCallback(
    (value: string) =>
      navigate({
        search: (prev) => ({
          ...prev,
          tab: value === "yours" ? "yours" : "discover",
        }),
        replace: true,
      }),
    [navigate]
  );
  const forAgent = parseSkillFor(search.for);
  const clearFor = useCallback(
    () => navigate({ search: (prev) => ({ ...prev, for: undefined }) }),
    [navigate]
  );
  const [writing, setWriting] = useState(false);
  const write = useCallback(() => setWriting(true), []);
  const addAction = useAddAction(forAgent, installed);

  return (
    <AppPage
      actions={
        <Button onClick={write} size="sm" variant="secondary">
          <Icon icon={Add01Icon} />
          New skill
        </Button>
      }
      subtitle="Procedures your agents follow when a task fits: write your own, or add one from the community."
      title="Skills"
    >
      {forAgent ? <ForAgentBar onClear={clearFor} owner={forAgent} /> : null}
      <Tabs className="mb-5" onValueChange={onTab} value={tab}>
        <TabsList>
          <TabsTrigger value="yours">
            Yours
            <span className="text-2xs text-fg-3 font-medium tabular-nums">
              {installed.length}
            </span>
          </TabsTrigger>
          <TabsTrigger value="discover">Discover</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "yours" ? (
        <YourSkills
          action={addAction}
          installed={installed}
          onOpen={openSkill}
          onWrite={write}
        />
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-0 flex-1 basis-[240px] sm:max-w-[340px]">
              <Icon
                aria-hidden="true"
                className="text-fg-4 absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
                icon={Search01Icon}
              />
              <Input
                aria-label="Search skills"
                className="pl-[30px]"
                onChange={onQuery}
                placeholder="Search community skills"
                type="search"
                value={query}
              />
            </div>
            {searching ? null : (
              <ToggleGroup
                aria-label="Category"
                className="flex-wrap"
                onValueChange={onCategory}
                type="single"
                value={category}
              >
                {SKILL_CATEGORIES.map((item) => (
                  <ToggleGroupItem key={item.id} value={item.id}>
                    {item.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </div>
          <section>
            <SectionHeading>{heading}</SectionHeading>
            <Catalog
              action={addAction}
              category={category}
              installedOn={installedOn}
              onOpen={openSkill}
              search={query}
            />
          </section>
        </>
      )}

      <SkillSheet onClose={close} skill={shown} />
      <NewSkillDialog
        onOpenChange={setWriting}
        open={writing}
        owner={forAgent ?? undefined}
      />
    </AppPage>
  );
}
