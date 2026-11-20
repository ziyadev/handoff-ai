import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { AppPage } from "#/components/app-page.tsx";
import { ConnectRepoDialog } from "#/components/repositories/connect-repo-dialog.tsx";
import { RepoCard } from "#/components/repositories/repo-card.tsx";
import { RepoSheet } from "#/components/repositories/repo-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { GithubRepo, Repository } from "#/lib/mock-repositories.ts";
import { availableGithubRepos, repositories } from "#/lib/mock-repositories.ts";
import { seo } from "#/lib/seo.ts";

export const Route = createFileRoute("/_app/repositories")({
  // `?repo=<id>` opens the repository sheet (deep-linkable).
  validateSearch: z.object({ repo: z.string().optional() }),
  head: () => ({ meta: seo({ title: "Repositories" }) }),
  component: RepositoriesPage,
});

const fromGithub = (repo: GithubRepo): Repository => ({
  id: repo.name.split("/")[1] ?? repo.name,
  name: repo.name,
  description: "Connected just now. Add a setup script to build its sandbox.",
  defaultBranch: "main",
  language: repo.language,
  openThreads: 0,
  activeSessions: 0,
  setupStatus: "needs-setup",
  imageBuilt: null,
  sandboxSize: "medium",
  installCommand: "",
  testCommand: "",
  lastAgentPr: null,
  secrets: [],
  allowedRoles: ["investigator", "reviewer"],
});

const Summary = ({ repos }: { repos: Repository[] }) => {
  const ready = repos.filter((repo) => repo.setupStatus === "ready").length;
  const sessions = repos.reduce((sum, repo) => sum + repo.activeSessions, 0);
  const threads = repos.reduce((sum, repo) => sum + repo.openThreads, 0);
  const items = [
    { label: "Connected", value: repos.length },
    { label: "Sandboxes ready", value: `${ready}/${repos.length}` },
    { label: "Open threads", value: threads },
    { label: "Active sessions", value: sessions },
  ];
  return (
    <dl className="max-nav:grid-cols-2 mb-5 grid grid-cols-4 overflow-hidden rounded-xl border">
      {items.map((item) => (
        <div
          className="max-nav:[&:nth-child(3)]:border-l-0 max-nav:[&:nth-child(n+3)]:border-t flex flex-col gap-1 border-l px-4 py-3 first:border-l-0"
          key={item.label}
        >
          <dt className="text-fg-2 text-sm">{item.label}</dt>
          <dd className="text-[22px] leading-[1.1] font-semibold tracking-[-0.02em] tabular-nums">
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
};

function RepositoriesPage() {
  const { repo: repoId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [repos, setRepos] = useState<Repository[]>(repositories);
  const [connectOpen, setConnectOpen] = useState(false);
  const selected = repos.find((repo) => repo.id === repoId);
  const available = useMemo(
    () =>
      availableGithubRepos.filter(
        (candidate) => !repos.some((repo) => repo.name === candidate.name)
      ),
    [repos]
  );

  const closeSheet = useCallback(
    () => navigate({ search: {}, resetScroll: false }),
    [navigate]
  );
  const openConnect = useCallback(() => setConnectOpen(true), []);
  const saveRepo = useCallback(
    (next: Repository) => {
      setRepos((current) =>
        current.map((repo) => (repo.id === next.id ? next : repo))
      );
      toast.success(`Saved ${next.name}`);
      closeSheet();
    },
    [closeSheet]
  );
  const connect = useCallback(
    (names: string[]) => {
      const added = available
        .filter((repo) => names.includes(repo.name))
        .map(fromGithub);
      setRepos((current) => [...current, ...added]);
      setConnectOpen(false);
      const [first] = added;
      if (added.length === 1 && first) {
        toast.success(`Connected ${first.name}`, {
          action: {
            label: "Set up",
            onClick: () =>
              navigate({ search: { repo: first.id }, resetScroll: false }),
          },
        });
        return;
      }
      toast.success(`Connected ${added.length} repositories`);
    },
    [available, navigate]
  );

  return (
    <AppPage
      actions={
        <Button onClick={openConnect}>
          <PlusIcon />
          Connect repository
        </Button>
      }
      subtitle="GitHub repositories workers can check out, test and open pull requests against."
      title="Repositories"
    >
      <Summary repos={repos} />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-3">
        {repos.map((repo, index) => (
          <RepoCard index={index} key={repo.id} repo={repo} />
        ))}
      </div>
      <RepoSheet onClose={closeSheet} onSave={saveRepo} repo={selected} />
      <ConnectRepoDialog
        available={available}
        onConnect={connect}
        onOpenChange={setConnectOpen}
        open={connectOpen}
      />
    </AppPage>
  );
}
