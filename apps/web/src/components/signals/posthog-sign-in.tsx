import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import {
  AlertCircleIcon,
  LinkSquare02Icon,
  ReloadIcon,
} from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { SourceGlyph } from "#/components/signals/signal-parts.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import type { IntegrationAuthRequest } from "#/lib/integration-types.ts";
import {
  openAuthPopup,
  reopenAuthPopup,
  useIntegration,
  useIntegrationClient,
} from "#/lib/integrations.ts";
import type { PosthogProjectOptions } from "#/lib/signals.ts";
import { signalErrorMessage, usePosthogProjects } from "#/lib/signals.ts";

// "Sign in with PostHog" for the PostHog signal source: reuses the PostHog
// integration's OAuth connection when there is one, otherwise runs the same
// popup sign-in as Integrations (a personal connection, tools start
// read-only), then lists the account's projects (US or EU cloud, detected by
// the backend) to pick from.

export interface PosthogPick {
  connectionId: Id<"integrationConnections">;
  host: string;
  projectId: string;
  projectName: string;
}

type SignIn =
  | { status: "idle" }
  | { status: "failed"; message: string }
  | {
      needsWindow: boolean;
      request: IntegrationAuthRequest | null;
      status: "waiting";
    };

type Project = PosthogProjectOptions["projects"][number];

const byOrganization = (projects: readonly Project[]) => {
  const groups = new Map<string, Project[]>();
  for (const project of projects) {
    const group = groups.get(project.organization);
    if (group) {
      group.push(project);
    } else {
      groups.set(project.organization, [project]);
    }
  }
  return [...groups];
};

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && !signalErrorMessage(error, "")
    ? error.message || fallback
    : signalErrorMessage(error, fallback);

const ErrorLine = ({ children }: { children: string }) => (
  <p className="text-red flex items-start gap-1 text-xs" role="alert">
    <Icon
      aria-hidden="true"
      className="mt-px size-3 shrink-0"
      icon={AlertCircleIcon}
    />
    {children}
  </p>
);

const ProjectPicker = ({
  connectionId,
  accountName,
  pick,
  onPick,
  onSignInAgain,
}: {
  accountName: string;
  connectionId: Id<"integrationConnections">;
  onPick: (pick: PosthogPick | null) => void;
  onSignInAgain: () => void;
  pick: PosthogPick | null;
}) => {
  const id = useId();
  const projects = usePosthogProjects(connectionId);
  const options = projects.data;
  const only = options?.projects.length === 1 ? options.projects[0] : null;
  const pickedId = pick?.projectId ?? null;

  // One project: nothing to choose.
  useEffect(() => {
    if (options && only && pickedId === null) {
      onPick({
        connectionId,
        host: options.host,
        projectId: only.id,
        projectName: only.name,
      });
    }
  }, [connectionId, only, onPick, options, pickedId]);

  const change = useCallback(
    (projectId: string) => {
      const project = options?.projects.find((item) => item.id === projectId);
      if (options && project) {
        onPick({
          connectionId,
          host: options.host,
          projectId: project.id,
          projectName: project.name,
        });
      }
    },
    [connectionId, onPick, options]
  );
  const retry = useCallback(() => {
    projects.refetch();
  }, [projects]);

  if (projects.isPending) {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Project</span>
        <Skeleton className="h-7.5 w-full rounded-md" />
        <p className="text-fg-3 text-xs">Loading your PostHog projects…</p>
      </div>
    );
  }
  if (projects.isError || !options) {
    return (
      <div className="flex flex-col items-start gap-2">
        <ErrorLine>
          {errorText(projects.error, "Couldn't list your PostHog projects.")}
        </ErrorLine>
        <div className="flex gap-2">
          <Button onClick={retry} size="sm" type="button" variant="secondary">
            <Icon icon={ReloadIcon} />
            Try again
          </Button>
          <Button
            onClick={onSignInAgain}
            size="sm"
            type="button"
            variant="ghost"
          >
            Sign in again
          </Button>
        </div>
      </div>
    );
  }
  const region = options.host.includes("eu.") ? "EU" : "US";
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium" htmlFor={id}>
        Project
      </label>
      {options.projects.length === 0 ? (
        <ErrorLine>
          This PostHog account can&rsquo;t see any projects. Sign in again and
          allow access to a project.
        </ErrorLine>
      ) : (
        <Select onValueChange={change} value={pickedId ?? ""}>
          <SelectTrigger className="w-full" id={id}>
            <SelectValue placeholder="Pick a project">
              {pick?.projectName}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {byOrganization(options.projects).map(([organization, items]) => (
              <SelectGroup key={organization}>
                <SelectLabel>{organization}</SelectLabel>
                {items.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      )}
      <p className="text-fg-3 text-xs">
        Signed in as {accountName} ({region} cloud). Handoff adds an error
        tracking destination to this project.{" "}
        <button
          className="text-primary underline-offset-3 hover:underline"
          onClick={onSignInAgain}
          type="button"
        >
          Use another account
        </button>
      </p>
    </div>
  );
};

export const PosthogSignIn = ({
  pick,
  onPick,
}: {
  onPick: (pick: PosthogPick | null) => void;
  pick: PosthogPick | null;
}) => {
  const integration = useIntegration("posthog");
  const connection = integration?.connection ?? null;
  // PostHog connections are always OAuth (the backend checks it too).
  const usable = connection?.health === "healthy" ? connection : null;
  const client = useIntegrationClient();
  const [signIn, setSignIn] = useState<SignIn>({ status: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  /** Must run in the click handler: the popup opens synchronously. */
  const start = useCallback(() => {
    const popup = openAuthPopup();
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    onPick(null);
    setSignIn({ status: "waiting", request: null, needsWindow: false });
    const run = async () => {
      try {
        const request = await client.authorize(
          {
            integrationId: "posthog",
            scope: "personal",
            disabledTools: [],
            readOnly: true,
          },
          popup
        );
        if (abort.signal.aborted) {
          return;
        }
        setSignIn({ status: "waiting", request, needsWindow: !request.opened });
        await client.waitForAuthorization(request, abort.signal);
        if (!abort.signal.aborted) {
          setSignIn({ status: "idle" });
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          setSignIn({
            status: "failed",
            message: errorText(error, "Sign-in failed. Nothing was connected."),
          });
        }
      }
    };
    run();
  }, [client, onPick]);

  const request = signIn.status === "waiting" ? signIn.request : null;
  const reopen = useCallback(() => {
    if (request) {
      setSignIn({
        status: "waiting",
        request,
        needsWindow: !reopenAuthPopup(request.url),
      });
    }
  }, [request]);
  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setSignIn({ status: "idle" });
    if (request) {
      client.cancelAuthorization(request.id).catch(() => undefined);
    }
  }, [client, request]);

  if (signIn.status === "waiting") {
    return (
      <div className="flex flex-col items-start gap-2 rounded-lg border p-3">
        <p
          aria-live="polite"
          className="text-fg-2 flex items-center gap-2 text-sm"
          role="status"
        >
          {signIn.needsWindow ? null : <Spinner className="text-fg-3" />}
          {signIn.needsWindow
            ? "Open the PostHog sign-in window to continue."
            : "Finish signing in to PostHog in the other window."}
        </p>
        <div className="flex gap-2">
          <Button
            disabled={!request}
            onClick={reopen}
            size="sm"
            type="button"
            variant={signIn.needsWindow ? "default" : "secondary"}
          >
            <Icon icon={LinkSquare02Icon} />
            {signIn.needsWindow ? "Open sign-in window" : "Reopen window"}
          </Button>
          <Button onClick={cancel} size="sm" type="button" variant="ghost">
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  if (usable) {
    return (
      <ProjectPicker
        accountName={usable.account.name}
        connectionId={usable.id as Id<"integrationConnections">}
        onPick={onPick}
        onSignInAgain={start}
        pick={pick}
      />
    );
  }

  const expired = connection?.health === "auth-expired";
  return (
    <div className="flex flex-col items-start gap-2.5 rounded-lg border p-3">
      <p className="text-fg-2 text-xs leading-[1.5]">
        {expired
          ? "Your PostHog sign-in expired. Sign in again, then pick a project."
          : "Sign in to PostHog and pick a project. Handoff creates the error tracking destination for you; US and EU cloud both work."}
      </p>
      <Button onClick={start} type="button" variant="secondary">
        <SourceGlyph kind="posthog" size={14} />
        Sign in with PostHog
      </Button>
      {signIn.status === "failed" ? (
        <ErrorLine>{signIn.message}</ErrorLine>
      ) : null}
    </div>
  );
};
