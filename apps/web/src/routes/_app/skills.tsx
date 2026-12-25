import { SKILL_CATEGORIES } from "@handoff/backend/convex/skillModel";
import {
  Alert02Icon,
  Search01Icon,
  SparklesIcon,
  WifiDisconnected01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { ChangeEvent, ReactNode } from "react";
import { useCallback, useMemo } from "react";
import { AppPage } from "#/components/app-page.tsx";
import { EmptyState } from "#/components/empty-state.tsx";
import {
  SkillCard,
  SkillGridSkeleton,
} from "#/components/skills/skill-parts.tsx";
import { SkillSheet } from "#/components/skills/skill-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import { ToggleGroup, ToggleGroupItem } from "#/components/ui/toggle-group.tsx";
import { prefetch } from "#/lib/route-data.ts";
import { choiceParam, searchParams, textParam } from "#/lib/search-params.ts";
import { seo } from "#/lib/seo.ts";
import type {
  CatalogSkill,
  InstalledSkill,
  SkillCategoryId,
} from "#/lib/skills.ts";
import {
  installedSkillsQuery,
  isOfflineError,
  MIN_SEARCH_LENGTH,
  skillErrorMessage,
  skillErrorTitle,
  useSkillCatalog,
  useSkillDescriptions,
} from "#/lib/skills.ts";
import { agentRolesQuery, orchestratorsQuery } from "#/lib/team.ts";

// The Skills marketplace (docs/skills-marketplace.md): the public skills.sh
// catalog by category or search, the workspace's installed skills, and a
// detail drawer that adds a skill to roles and orchestrators.

const CATEGORY_IDS = SKILL_CATEGORIES.map((category) => category.id);
const DEFAULT_CATEGORY: SkillCategoryId = "popular";
const PAGE_QUERIES = [
  installedSkillsQuery,
  agentRolesQuery,
  orchestratorsQuery,
];

export const Route = createFileRoute("/_app/skills")({
  // `?q=` searches, `?category=` browses, `?skill=<owner/repo/slug>` opens one.
  validateSearch: searchParams({
    q: textParam,
    category: choiceParam(CATEGORY_IDS),
    skill: textParam,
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
  category: SkillCategoryId;
  installedOn: (id: string) => number;
  onOpen: (skill: CatalogSkill) => void;
  search: string;
}

const Catalog = ({ category, search, installedOn, onOpen }: CatalogProps) => {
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

  return (
    <AppPage
      subtitle="Instructions and scripts your agents load when a task fits, from the skills.sh directory."
      title="Skills"
    >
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
            placeholder="Search skills.sh"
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

      {installed.length > 0 && !searching ? (
        <section className="mb-7">
          <SectionHeading count={installed.length}>
            Installed in this workspace
          </SectionHeading>
          <div className={GRID}>
            {installed.map((skill) => (
              <SkillCard
                description={skill.description}
                installedOn={skill.targets.length}
                key={skill._id}
                onOpen={openSkill}
                skill={asCatalog(skill)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section>
        <SectionHeading>{heading}</SectionHeading>
        <Catalog
          category={category}
          installedOn={installedOn}
          onOpen={openSkill}
          search={query}
        />
      </section>
      {installed.length === 0 && !searching ? (
        <p className="text-fg-3 mt-6 flex items-center gap-1.5 text-sm">
          <Icon className="size-3.5" icon={SparklesIcon} />
          Open a skill and use “Add to…” to give it to an agent role or an
          orchestrator.
        </p>
      ) : null}

      <SkillSheet onClose={close} skill={shown} />
    </AppPage>
  );
}
