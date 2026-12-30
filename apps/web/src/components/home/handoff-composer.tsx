import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { PermissionMode } from "@handoff/backend/convex/threadModel";
import { orchestratorDefaultMode } from "@handoff/backend/convex/threadPermissions";
import {
  ArrowUp02Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type {
  ChangeEvent,
  ClipboardEvent,
  KeyboardEvent,
  Ref,
  RefObject,
} from "react";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  AttachButton,
  AttachmentChip,
  ComposerFooter,
  ComposerFrame,
  ComposerHeader,
  ComposerSubmit,
  ComposerTextarea,
} from "#/components/composer/composer-frame.tsx";
import { PermissionModePicker } from "#/components/composer/permission-mode-picker.tsx";
import type { AttachmentsState } from "#/components/composer/use-attachments.ts";
import { useAttachments } from "#/components/composer/use-attachments.ts";
import type { ComposerExtras } from "#/components/home/composer-args.ts";
import {
  githubUrlIn,
  NO_EXTRAS,
  threadArgs,
} from "#/components/home/composer-args.ts";
import { ComposerMore } from "#/components/home/composer-more.tsx";
import {
  AUTO_REPO,
  ConnectRepositoryNote,
  NO_FOLDER,
  RepositoryChip,
  useLinkedRepository,
} from "#/components/home/composer-repository.tsx";
import { Alert, AlertDescription } from "#/components/ui/alert.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "#/components/ui/sheet.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { takeComposerDraft } from "#/lib/composer-draft.ts";
import { useCreateThread } from "#/lib/create-thread.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import type { Repository } from "#/lib/repositories.ts";
import { repositoriesOverviewQuery } from "#/lib/repositories.ts";
import { prefetchOnClient } from "#/lib/route-data.ts";
import { agentRolesQuery, useOrchestrators } from "#/lib/team.ts";
import type { OrchestratorView } from "#/lib/team-types.ts";
import { prefetchThread } from "#/lib/thread-prefetch.ts";
import {
  threadErrorMessage,
  threadParam,
  threadTimelineQuery,
} from "#/lib/threads.ts";
import { useViewer } from "#/lib/viewer.ts";
import { useActiveWorkspace, useCan } from "#/lib/workspace.ts";

/** A target picked from a link (`/dashboard?compose=1&orchestrator=<slug>`). */
export interface ComposerPreset {
  /** Orchestrator slug (the lead or a specialist that takes hand-offs). */
  orchestrator?: string;
  /** Agent role slug: preselects the orchestrator that owns the role. */
  role?: string;
}

export interface ComposerHandle {
  /** Scrolls the composer into view and focuses it (opens the sheet on phones). */
  focus: () => void;
}

const PHONE_QUERY = "(max-width: 639px)";
// The desktop app works on local folders: no GitHub links to paste.
const PLACEHOLDER = IS_DESKTOP
  ? "What should get done?"
  : "What should get done? Paste a GitHub link to pick the repo";
const EMPTY_ORCHESTRATORS: OrchestratorView[] = [];

const fullNameOf = (repo: { name: string; owner: string }): string =>
  `${repo.owner}/${repo.name}`;

/** The orchestrators that take new threads: the lead and open specialists. */
const useTargets = () => {
  const { orchestrators, isPending } = useOrchestrators();
  const targets = useMemo(
    () => orchestrators.filter((item) => item.isLead || item.acceptsHandoffs),
    [orchestrators]
  );
  return { isPending, targets: isPending ? EMPTY_ORCHESTRATORS : targets };
};

/** Applies a link's preset once its orchestrators (and roles) have loaded. */
const usePreset = (
  preset: ComposerPreset | undefined,
  targets: readonly OrchestratorView[],
  select: (id: Id<"orchestrators">) => void
) => {
  const wantsRole = preset?.role !== undefined;
  const { data: roles } = useQuery({ ...agentRolesQuery, enabled: wantsRole });
  const applied = useRef<ComposerPreset | undefined>(undefined);
  useEffect(() => {
    const waiting = targets.length === 0 || (wantsRole && roles === undefined);
    if (!preset || applied.current === preset || waiting) {
      return;
    }
    applied.current = preset;
    const owner = roles?.find(
      (item) => item.slug === preset.role
    )?.orchestratorId;
    const target = targets.find((item) =>
      preset.orchestrator
        ? item.slug === preset.orchestrator
        : item._id === owner
    );
    if (target) {
      select(target._id);
    }
  }, [preset, roles, select, targets, wantsRole]);
};

/**
 * The repository a new thread runs on: the one picked by hand, else the one a
 * pasted GitHub link names, else none ("No folder": research or discussion,
 * nothing to ship). While a link names one that isn't connected (`missing`)
 * there is none: sending asks first.
 */
/** What `api.threads.create` gets for the chip's value. */
const repositoryIdOf = (
  value: string,
  known: Id<"repositories"> | undefined
): Id<"repositories"> | null | undefined => {
  if (value === AUTO_REPO) {
    return;
  }
  if (value === NO_FOLDER) {
    return null;
  }
  // A folder added a moment ago is picked before the list (a query) has
  // it, on a busy computer: it still goes with the task.
  return known ?? (value as Id<"repositories">);
};

const useRepositoryChoice = (text: string) => {
  const { data: overview } = useQuery(repositoriesOverviewQuery);
  const [picked, setPicked] = useState<string | undefined>();
  const [pastedUrl, setPastedUrl] = useState<string>();
  const url = pastedUrl && text.includes(pastedUrl) ? pastedUrl : undefined;
  const { checking, linked } = useLinkedRepository(url);
  const linkedId =
    linked?.status === "connected" ? linked.repositoryId : undefined;
  // `null`: this viewer has no workspace, so there is nothing to pick from.
  const repositories: readonly Repository[] | undefined =
    overview === null ? [] : overview?.repositories;
  // An explicit "Let Handoff pick" (AUTO_REPO) counts as a pick too.
  const missing =
    picked === undefined && linked?.status === "not_connected"
      ? linked
      : undefined;
  const value = picked ?? linkedId ?? NO_FOLDER;
  const known = repositories?.find((repo) => repo._id === value);

  /** A newly pasted link wins over an earlier pick (not in the desktop app). */
  const readPaste = useCallback((pasted: string) => {
    const next = IS_DESKTOP ? undefined : githubUrlIn(pasted);
    if (next) {
      setPastedUrl(next);
      setPicked(undefined);
    }
  }, []);
  const reset = useCallback(() => {
    setPicked(undefined);
    setPastedUrl(undefined);
  }, []);
  return {
    /** The link is still being looked up: too early to send. */
    checking: checking && picked === undefined,
    missing,
    pick: setPicked,
    readPaste,
    repositories,
    /** `null` = no folder on purpose; undefined = Handoff picks. */
    repositoryId: repositoryIdOf(value, known?._id),
    reset,
    /** The chip's value. */
    value,
  };
};

type HandOffStatus = "backlog" | "todo";

/** Sending stopped because this repository (`owner/name`) isn't connected. */
interface AskedAbout {
  about: string;
  status: HandOffStatus;
}

interface ComposerState {
  /** Set after trying to send while the link's repository isn't connected. */
  asking: HandOffStatus | undefined;
  /** Files uploading / uploaded for the new thread's brief. */
  attachments: AttachmentsState;
  /** The lead's default mode (what the thread gets unless one is picked). */
  defaultMode: PermissionMode;
  extras: ComposerExtras;
  onHandOff: () => void;
  onSaveToBacklog: () => void;
  onSendWithoutRepository: () => void;
  onWarm: () => void;
  orchestrator: OrchestratorView | undefined;
  orchestrators: readonly OrchestratorView[];
  /** Picked by hand; undefined follows the default. */
  pickedMode: PermissionMode | undefined;
  repository: ReturnType<typeof useRepositoryChoice>;
  sending: boolean;
  setExtras: (extras: ComposerExtras) => void;
  setMode: (mode: PermissionMode | null) => void;
  setOrchestratorId: (id: Id<"orchestrators">) => void;
  setText: (text: string) => void;
  text: string;
}

interface ComposerFormProps extends ComposerState {
  autoFocus?: boolean;
  className?: string;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
}

// The hero composer (DESIGN.md 12 Composer): one card with the text and one
// row: attach, repository, what agents may do, More, send.
const ComposerForm = ({
  asking,
  attachments,
  autoFocus,
  className,
  defaultMode,
  extras,
  onHandOff,
  onSaveToBacklog,
  onSendWithoutRepository,
  onWarm,
  orchestrator,
  orchestrators,
  pickedMode,
  repository,
  sending,
  setExtras,
  setMode,
  setOrchestratorId,
  setText,
  text,
  textareaRef,
}: ComposerFormProps) => {
  const blocked =
    text.trim().length === 0 ||
    sending ||
    repository.checking ||
    attachments.uploading ||
    attachments.failed;

  const onChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setText(event.target.value),
    [setText]
  );

  // Pasted files (screenshots) attach; pasted text still goes through, and a
  // GitHub link in it picks the repository.
  const { add: addFiles } = attachments;
  const { readPaste } = repository;
  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = Array.from(event.clipboardData.files);
      const pasted = event.clipboardData.getData("text/plain");
      if (files.length > 0 && !pasted) {
        event.preventDefault();
        addFiles(files);
        return;
      }
      readPaste(pasted);
    },
    [addFiles, readPaste]
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) {
        return;
      }
      if (event.key === "Escape") {
        event.currentTarget.blur();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (!blocked) {
          onHandOff();
        }
      }
    },
    [blocked, onHandOff]
  );

  return (
    <ComposerFrame className={className} onFiles={attachments.add}>
      <ComposerHeader
        className="px-2.5 pt-2.5 pb-0"
        open={attachments.attachments.length > 0}
      >
        {attachments.attachments.map((attachment) => (
          <AttachmentChip
            attachment={attachment}
            key={attachment.id}
            onRemove={attachments.remove}
          />
        ))}
      </ComposerHeader>
      <ComposerTextarea
        aria-label="What should get done?"
        autoFocus={autoFocus}
        onChange={onChange}
        onFocus={onWarm}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        placeholder={PLACEHOLDER}
        readOnly={sending}
        ref={textareaRef}
        value={text}
      />
      {repository.missing ? (
        <ConnectRepositoryNote
          asking={asking}
          fullName={fullNameOf(repository.missing)}
          installed={repository.missing.installed}
          onSendWithout={onSendWithoutRepository}
          sending={sending}
          text={text}
        />
      ) : null}
      <ComposerFooter className="gap-0.5 px-2 pt-0.5 pb-2">
        <AttachButton onFiles={attachments.add} />
        <RepositoryChip
          noFolder
          onChange={repository.pick}
          repositories={repository.repositories}
          text={text}
          unset={repository.missing !== undefined}
          value={repository.value}
        />
        <PermissionModePicker
          defaultMode={defaultMode}
          onChange={setMode}
          overridden={pickedMode !== undefined}
          size="default"
          value={pickedMode ?? defaultMode}
        />
        <ComposerMore
          backlogDisabled={blocked}
          extras={extras}
          onExtrasChange={setExtras}
          onOrchestratorChange={setOrchestratorId}
          onSaveToBacklog={onSaveToBacklog}
          orchestrator={orchestrator}
          orchestrators={orchestrators}
        />
        <ComposerSubmit
          action="hand off"
          disabled={blocked}
          label="Hand off"
          loading={sending}
          onClick={onHandOff}
        />
      </ComposerFooter>
    </ComposerFrame>
  );
};

interface MobileComposerProps extends ComposerState {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

// Below 640px the composer is a one-line field that opens a bottom sheet, so
// the keyboard never covers the pickers (DESIGN.md 12, 4.2 bottom sheets).
const MobileComposer = ({
  open,
  onOpenChange,
  ...state
}: MobileComposerProps) => {
  const openSheet = useCallback(() => onOpenChange(true), [onOpenChange]);
  return (
    <div className="sm:hidden">
      <button
        className="border-border bg-surface-2 text-fg-3 flex h-10 w-full items-center gap-2 rounded-2xl border px-3 text-left text-base"
        onClick={openSheet}
        type="button"
      >
        <span className="min-w-0 flex-1 truncate">
          {state.text.trim() || "What should get done?"}
        </span>
        <span className="bg-primary text-primary-foreground grid size-6.5 place-items-center rounded-full">
          <Icon className="size-3.5" icon={ArrowUp02Icon} />
        </span>
      </button>
      <Sheet onOpenChange={onOpenChange} open={open}>
        <SheetContent
          className="max-h-[92vh] gap-0 rounded-t-2xl p-0"
          side="bottom"
        >
          <SheetHeader className="px-4 pt-3.5 pb-2">
            <SheetTitle className="text-md font-semibold">
              New thread
            </SheetTitle>
            <SheetDescription className="sr-only">
              Describe the work and hand it off.
            </SheetDescription>
          </SheetHeader>
          <ComposerForm {...state} autoFocus className="mx-3 mb-3" />
        </SheetContent>
      </Sheet>
    </div>
  );
};

interface HandoffComposerProps {
  handle?: Ref<ComposerHandle>;
  /** Preselects an orchestrator (from `?compose=1&orchestrator=` / `&role=`). */
  preset?: ComposerPreset;
}

export const HandoffComposer = ({ handle, preset }: HandoffComposerProps) => {
  const { workspace } = useActiveWorkspace();
  const canCreate = useCan("thread:create");
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useCreateThread();
  const { targets } = useTargets();
  const attachments = useAttachments();
  const [text, setText] = useState("");
  const repository = useRepositoryChoice(text);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [ask, setAsk] = useState<AskedAbout | undefined>();
  const [pickedMode, setPickedMode] = useState<PermissionMode>();
  const [extras, setExtras] = useState<ComposerExtras>(NO_EXTRAS);
  // For this thread only: the next one starts with the lead again.
  const [orchestratorId, setOrchestratorId] = useState<Id<"orchestrators">>();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const lead = targets.find((item) => item.isLead);
  const orchestrator =
    targets.find((item) => item._id === orchestratorId) ?? lead;
  usePreset(preset, targets, setOrchestratorId);
  const setMode = useCallback(
    (mode: PermissionMode | null) => setPickedMode(mode ?? undefined),
    []
  );

  // Back from connecting GitHub: the text that was here when they left, and
  // the link in it picks its repository again.
  const { missing, readPaste } = repository;
  const { id: userId } = useViewer();
  useEffect(() => {
    const draft = takeComposerDraft(userId);
    if (draft) {
      setText((current) => current || draft);
      readPaste(draft);
    }
  }, [readPaste, userId]);

  const focus = useCallback(() => {
    if (window.matchMedia(PHONE_QUERY).matches) {
      setSheetOpen(true);
      return;
    }
    wrapperRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    textareaRef.current?.focus({ preventScroll: true });
  }, []);
  useImperativeHandle(handle, () => ({ focus }), [focus]);

  // The thread page's code loads while the user types.
  const onWarm = useCallback(() => {
    router
      .loadRouteChunk(router.routesById["/_app/threads/$threadId"])
      ?.catch(() => undefined);
  }, [router]);

  // On failure everything stays, so nothing is lost.
  const handOff = async (
    status: HandOffStatus,
    { withoutRepository = false } = {}
  ) => {
    if (
      !text.trim() ||
      sendingRef.current ||
      repository.checking ||
      attachments.uploading ||
      attachments.failed
    ) {
      return;
    }
    if (missing && !withoutRepository) {
      setAsk({ about: fullNameOf(missing), status });
      return;
    }
    sendingRef.current = true;
    setSending(true);
    let created: Awaited<ReturnType<typeof create>>;
    try {
      created = await create(
        threadArgs(text, {
          attachmentIds: attachments.attachmentIds,
          extras,
          orchestratorId: orchestrator?._id,
          permissionMode: pickedMode,
          repositoryId: withoutRepository ? null : repository.repositoryId,
          status,
        })
      );
    } catch (error) {
      toast.error(
        threadErrorMessage(error, "Couldn't hand this off. Try again.")
      );
      return;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
    const { key, threadId } = created;
    const target = {
      to: "/threads/$threadId",
      params: { threadId: threadParam(key) },
    } as const;
    if (status === "todo") {
      prefetchOnClient(queryClient, threadTimelineQuery(threadId));
      prefetchThread(queryClient, key, { hover: false });
      navigate(target).catch(() => undefined);
    } else {
      toast.success(`Saved ${key} to Backlog`, {
        action: { label: "Open", onClick: () => navigate(target) },
      });
    }
    setText("");
    setExtras(NO_EXTRAS);
    setPickedMode(undefined);
    setOrchestratorId(undefined);
    setAsk(undefined);
    repository.reset();
    attachments.clear();
    setSheetOpen(false);
  };

  const onHandOff = () => {
    handOff("todo").catch(() => undefined);
  };
  const onSaveToBacklog = () => {
    handOff("backlog").catch(() => undefined);
  };

  const askedAboutThis =
    ask !== undefined &&
    missing !== undefined &&
    ask.about === fullNameOf(missing);
  const asking = askedAboutThis ? ask.status : undefined;
  const onSendWithoutRepository = () => {
    handOff(asking ?? "todo", { withoutRepository: true }).catch(
      () => undefined
    );
  };

  // Permissions arrive with the workspace; don't flash the role notice.
  if (!workspace) {
    return <Skeleton className="h-[132px] rounded-2xl" />;
  }

  if (!canCreate) {
    return (
      <Alert variant="note">
        <Icon icon={InformationCircleIcon} />
        <AlertDescription className="text-foreground">
          Your role can't create threads. Ask an admin.
        </AlertDescription>
      </Alert>
    );
  }

  const state: ComposerState = {
    asking,
    attachments,
    defaultMode: orchestratorDefaultMode(lead ?? null),
    extras,
    onHandOff,
    onSaveToBacklog,
    onSendWithoutRepository,
    onWarm,
    orchestrator,
    orchestrators: targets,
    pickedMode,
    repository,
    sending,
    setExtras,
    setMode,
    setOrchestratorId,
    setText,
    text,
  };

  return (
    <div className="scroll-mt-4" ref={wrapperRef}>
      <div className="max-sm:hidden">
        <ComposerForm {...state} textareaRef={textareaRef} />
      </div>
      <MobileComposer {...state} onOpenChange={setSheetOpen} open={sheetOpen} />
    </div>
  );
};
