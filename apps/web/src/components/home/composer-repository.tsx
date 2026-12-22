import { convexQuery } from "@convex-dev/react-query";
import { api } from "@handoff/backend/convex/_generated/api";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { useConnectGithub } from "#/components/connections/use-connect-github.tsx";
import type { PickerGroup } from "#/components/home/entity-picker.tsx";
import { EntityPicker } from "#/components/home/entity-picker.tsx";
import { LeadAvatar } from "#/components/orchestrator/lead-mark.tsx";
import { RepoTile } from "#/components/repositories/repo-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { saveComposerDraft } from "#/lib/composer-draft.ts";
import type { Repository } from "#/lib/repositories.ts";
import { useCan } from "#/lib/workspace.ts";

/** Picker value for "let Handoff pick a repository". */
export const AUTO_REPO = "";
/** Picker glyph size (matches the orchestrator avatars). */
const ICON_SIZE = 16;

const repositoryGroups = (
  repositories: readonly Repository[]
): PickerGroup[] => [
  {
    id: "repositories",
    heading: "Repositories",
    options: repositories.map((repo) => ({
      id: repo._id,
      label: repo.fullName,
      icon: <RepoTile className="rounded-[5px]" size={ICON_SIZE} />,
    })),
  },
  {
    id: "auto",
    options: [
      {
        id: AUTO_REPO,
        label: "Let Handoff pick",
        icon: <LeadAvatar size={ICON_SIZE} />,
      },
    ],
  },
];

interface RepositoryChipProps {
  onChange: (id: string) => void;
  /** Undefined while loading. */
  repositories: readonly Repository[] | undefined;
  /** The composer's text, kept while the user is at GitHub. */
  text: string;
  value: string;
}

/** Where the work happens; "Connect GitHub" until there is a repository. */
export const RepositoryChip = ({
  onChange,
  repositories,
  text,
  value,
}: RepositoryChipProps) => {
  const canConnect = useCan("integration:manage");
  const keepText = useCallback(() => saveComposerDraft(text), [text]);
  const { connect, dialog, pending } = useConnectGithub({
    beforeLeave: keepText,
  });
  const groups = useMemo(
    () => repositoryGroups(repositories ?? []),
    [repositories]
  );
  if (repositories === undefined) {
    return <Skeleton className="h-6.5 w-24 rounded-md" />;
  }
  if (repositories.length > 0) {
    return (
      <EntityPicker
        emptyLabel="Let Handoff pick"
        groups={groups}
        label="Repository"
        onChange={onChange}
        searchPlaceholder="Search repositories…"
        value={value}
      />
    );
  }
  if (!canConnect) {
    return null;
  }
  return (
    <>
      <Button
        className="text-fg-2"
        disabled={pending}
        onClick={connect}
        size="sm"
        variant="ghost"
      >
        <IntegrationIcon name="github" size={14} />
        Connect GitHub
      </Button>
      {dialog}
    </>
  );
};

/** What a pasted GitHub URL points at in this workspace. */
export const useLinkedRepository = (url: string | undefined) => {
  const { data } = useQuery(
    convexQuery(api.repositories.resolveUrl, url ? { url } : "skip")
  );
  return url ? data : undefined;
};

interface ConnectRepositoryNoteProps {
  /** `owner/name` from the pasted URL. */
  fullName: string;
  /** The GitHub App is on that account: the repository only needs picking. */
  installed: boolean;
  text: string;
}

/** Under the text when a pasted URL's repository isn't connected yet. */
export const ConnectRepositoryNote = ({
  fullName,
  installed,
  text,
}: ConnectRepositoryNoteProps) => {
  const canConnect = useCan("integration:manage");
  const keepText = useCallback(() => saveComposerDraft(text), [text]);
  const { connect, dialog, pending } = useConnectGithub({
    beforeLeave: keepText,
    installed,
  });
  return (
    <div className="animate-rise-in flex min-w-0 items-center gap-2 px-3.5 pb-1.5 text-sm">
      {canConnect ? (
        <Button
          className="max-w-full min-w-0"
          disabled={pending}
          onClick={connect}
          size="sm"
          variant="secondary"
        >
          <IntegrationIcon name="github" size={14} />
          <span className="truncate">Connect {fullName}</span>
        </Button>
      ) : (
        <p className="text-fg-3 [overflow-wrap:anywhere]">
          {fullName} isn't connected. Ask an admin to connect it.
        </p>
      )}
      {dialog}
    </div>
  );
};
