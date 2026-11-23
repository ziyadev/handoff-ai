import {
  Add01Icon,
  FileSearchIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  Unlink02Icon,
} from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";
import { IntegrationIcon } from "#/components/brand-icons/brand-icon.tsx";
import { OrchestratorAvatar } from "#/components/orchestrator/orchestrator-avatar.tsx";
import {
  noChecksLabel,
  ParticipantAvatar,
} from "#/components/thread/thread-parts.tsx";
import type { ResolvedLink } from "#/components/thread/use-thread-state.ts";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "#/components/ui/popover.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "#/components/ui/tooltip.tsx";
import type { ParsedLink } from "#/lib/thread-links.ts";
import {
  isSameLinkTarget,
  linkLabel,
  parseLinkUrl,
} from "#/lib/thread-links.ts";
import type {
  ChecksState,
  PullRequestState,
  ThreadLink,
} from "#/lib/thread-types.ts";

export interface LinkActions {
  /** Resolves true once the link is attached (errors are toasted). */
  onAddLink: (link: ParsedLink) => Promise<boolean>;
  onRestoreLink: (id: string) => void;
  /** Resolves true once the link is detached (errors are toasted). */
  onUnlink: (id: string) => Promise<boolean>;
}

type ChipVariant = "default" | "green" | "amber" | "violet";

const providerStateVariant: Record<string, ChipVariant> = {
  Open: "green",
  "In progress": "amber",
  "In review": "violet",
  Done: "green",
  Merged: "violet",
};

/** The chip on a row: live PR state, else whatever the provider reported. */
const stateOf = (
  item: ResolvedLink
): { label: string; variant: ChipVariant } | undefined => {
  if (item.pr) {
    return prStateChip[item.pr.state];
  }
  const { state } = item.link;
  return state
    ? { label: state, variant: providerStateVariant[state] ?? "default" }
    : undefined;
};

const prStateChip: Record<
  PullRequestState,
  { label: string; variant: ChipVariant }
> = {
  draft: { label: "Draft", variant: "default" },
  open: { label: "Ready for review", variant: "green" },
  merged: { label: "Merged", variant: "violet" },
  closed: { label: "Closed", variant: "default" },
};

const checksDot: Record<ChecksState, string> = {
  passing: "bg-green",
  running: "bg-st-progress motion-safe:animate-pulse",
  failing: "bg-red",
};

/** 20px neutral tile: the provider's mark, or the PR glyph coloured by state. */
const LinkGlyph = ({
  className,
  item,
  size = 20,
}: {
  className?: string;
  item: Pick<ResolvedLink, "pr"> & { link: Pick<ThreadLink, "provider"> };
  size?: number;
}) => {
  const icon = Math.round(size * 0.6);
  const draft = item.pr?.state === "draft";
  const PrIcon = draft ? GitPullRequestDraftIcon : GitPullRequestIcon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-surface-2 grid shrink-0 place-items-center rounded-md border",
        className
      )}
      style={{ width: size, height: size }}
    >
      {item.pr ? (
        <Icon
          className={draft ? "text-fg-3" : "text-green"}
          icon={PrIcon}
          style={{ width: icon, height: icon }}
        />
      ) : (
        <IntegrationIcon name={item.link.provider} size={icon} />
      )}
    </span>
  );
};

/** "#482 · ● 5/7 checks · +64 −9" or "STOREFRONT-4F2 · 1,284 events". */
const LinkMeta = ({ item }: { item: ResolvedLink }) => {
  const { link, pr } = item;
  const parts: ReactNode[] = [
    <span className="font-mono text-[11px]" key="ref">
      {link.ref}
    </span>,
  ];
  if (pr) {
    parts.push(
      <span className="flex items-center gap-1 tabular-nums" key="checks">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 rounded-full",
            pr.checks.total === 0 ? "bg-fg-4" : checksDot[pr.checks.state]
          )}
        />
        {pr.checks.total === 0
          ? noChecksLabel(pr)
          : `${pr.checks.done}/${pr.checks.total} checks`}
      </span>,
      <span className="tabular-nums" key="diff">
        <span className="text-green">+{pr.additions}</span>{" "}
        <span className="text-red">−{pr.deletions}</span>
      </span>
    );
  } else if (link.detail) {
    parts.push(
      <span className="truncate" key="detail">
        {link.detail}
      </span>
    );
  }
  return (
    <span className="text-fg-3 flex min-w-0 items-center gap-1.5 text-xs">
      {parts.map((part, index) => (
        <span className="flex min-w-0 items-center gap-1.5" key={String(index)}>
          {index > 0 ? <span aria-hidden="true">·</span> : null}
          {part}
        </span>
      ))}
    </span>
  );
};

/** "Linked by (avatar) Maya Chen · linked manually · 10:46". */
const LinkedBy = ({ item }: { item: ResolvedLink }) => {
  const { link, linker } = item;
  return (
    <span className="text-fg-3 text-xs leading-[1.45]">
      Linked by{" "}
      {/* overflow-hidden pins the baseline to the box bottom, so initials, photos and tiles sit alike */}
      <span className="mr-1 inline-block overflow-hidden align-[-3px]">
        {linker ? (
          <ParticipantAvatar participant={linker} size={14} />
        ) : (
          <OrchestratorAvatar isLead size={14} />
        )}
      </span>
      <span className="text-fg-2 font-medium">{linker?.name ?? "Handoff"}</span>
      {" · "}
      {link.how}
      {" · "}
      <time className="tabular-nums">{link.at}</time>
    </span>
  );
};

const RowAction = ({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

const LinkRow = ({
  item,
  onUnlink,
}: {
  item: ResolvedLink;
  onUnlink: (id: string) => void;
}) => {
  const { link, sessionId } = item;
  const state = stateOf(item);
  const unlink = useCallback(() => onUnlink(link.id), [link.id, onUnlink]);
  const hasActions = Boolean(sessionId) || !link.source;
  return (
    <li className="group/link hover:bg-surface-2 relative mx-1 grid grid-cols-[20px_minmax(0,1fr)] content-start gap-x-2.5 gap-y-0.5 rounded-md px-3 py-2 transition-colors">
      <LinkGlyph className="row-span-3 mt-px" item={item} />
      <span className="flex h-5 min-w-0 items-center gap-2">
        <a
          aria-label={`${link.title}, ${linkLabel(link)} ${link.ref}${state ? `, ${state.label}` : ""} (opens in a new tab)`}
          className="min-w-0 truncate text-base font-[450] outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]"
          href={link.url}
          rel="noopener noreferrer"
          target="_blank"
          title={link.title}
        >
          {link.title}
        </a>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {state ? (
            <Badge
              className={cn(
                hasActions &&
                  "group-focus-within/link:hidden group-hover/link:hidden pointer-coarse:inline-flex"
              )}
              variant={state.variant}
            >
              {state.label}
            </Badge>
          ) : null}
          {hasActions ? (
            <span className="relative z-10 -my-1 hidden items-center gap-0.5 group-focus-within/link:flex group-hover/link:flex pointer-coarse:flex">
              {sessionId ? (
                <RowAction label="Review changes">
                  <Button asChild size="icon-xs" variant="ghost">
                    <Link
                      aria-label={`Review changes in ${link.ref}`}
                      params={{ sessionId }}
                      search={{ tab: "changes" }}
                      to="/sessions/$sessionId"
                    >
                      <Icon icon={FileSearchIcon} />
                    </Link>
                  </Button>
                </RowAction>
              ) : null}
              {link.source ? null : (
                <RowAction label="Unlink">
                  <Button
                    aria-label={`Unlink ${link.ref}`}
                    onClick={unlink}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <Icon icon={Unlink02Icon} />
                  </Button>
                </RowAction>
              )}
            </span>
          ) : null}
        </span>
      </span>
      <LinkMeta item={item} />
      <LinkedBy item={item} />
    </li>
  );
};

type Draft =
  | { status: "empty" }
  | { status: "invalid" }
  | { link: ParsedLink; status: "duplicate" | "ready" };

const readDraft = (text: string, links: ResolvedLink[]): Draft => {
  if (!text.trim()) {
    return { status: "empty" };
  }
  const link = parseLinkUrl(text);
  if (!link) {
    return { status: "invalid" };
  }
  const existing = links.find((item) => isSameLinkTarget(item.link, link));
  return existing
    ? { status: "duplicate", link: existing.link }
    : { status: "ready", link };
};

const draftHint: Record<Exclude<Draft["status"], "ready">, string> = {
  empty: "GitHub pull requests and issues, Linear tickets, Sentry issues.",
  invalid: "That isn't a GitHub, Linear or Sentry link.",
  duplicate: "Already linked to this thread.",
};

/** One-row preview of what "Link" will add. */
const DraftPreview = ({ link }: { link: ParsedLink }) => (
  <span className="flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5">
    <LinkGlyph item={{ link }} />
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-base font-[450]">{link.title}</span>
      <span className="text-fg-3 truncate text-xs">
        {linkLabel(link)} ·{" "}
        <span className="font-mono text-[11px]">{link.ref}</span>
      </span>
    </span>
  </span>
);

const AddLinkPopover = ({
  links,
  onAddLink,
}: {
  links: ResolvedLink[];
  onAddLink: LinkActions["onAddLink"];
}) => {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const inputId = useId();
  const hintId = useId();
  const draft = readDraft(text, links);

  const onOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) {
      setText("");
    }
  }, []);
  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setText(event.target.value),
    []
  );
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const [saving, setSaving] = useState(false);
  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (draft.status !== "ready" || saving) {
        return;
      }
      setSaving(true);
      const added = await onAddLink(draft.link);
      setSaving(false);
      if (added) {
        toast.success(`Linked ${draft.link.ref}`, {
          description: draft.link.title,
        });
        onOpenChange(false);
      }
    },
    [draft, onAddLink, onOpenChange, saving]
  );

  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <PopoverTrigger asChild>
        <Button
          className="text-fg-3 h-8 w-full justify-start gap-2 px-3 font-normal"
          variant="ghost"
        >
          <span className="grid size-5 place-items-center">
            <Icon icon={Add01Icon} />
          </span>
          Link
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(320px,calc(100vw-32px))] p-0"
        collisionPadding={16}
      >
        <form onSubmit={submit}>
          <div className="border-divider border-b p-2">
            <label className="sr-only" htmlFor={inputId}>
              Link URL
            </label>
            <Input
              aria-describedby={hintId}
              aria-invalid={draft.status === "invalid" || undefined}
              autoComplete="off"
              autoFocus
              id={inputId}
              onChange={onChange}
              placeholder="Paste a link…"
              spellCheck={false}
              type="url"
              value={text}
            />
          </div>
          <div className="p-1" id={hintId}>
            {draft.status === "empty" || draft.status === "invalid" ? (
              <p
                className={cn(
                  "px-2 py-1.5 text-xs",
                  draft.status === "invalid" ? "text-red" : "text-fg-3"
                )}
              >
                {draftHint[draft.status]}
              </p>
            ) : (
              <>
                <DraftPreview link={draft.link} />
                {draft.status === "duplicate" ? (
                  <p className="text-fg-3 px-2 pb-1.5 text-xs">
                    {draftHint.duplicate}
                  </p>
                ) : null}
              </>
            )}
          </div>
          <div className="flex items-center justify-end gap-1.5 border-t px-2 py-2">
            <Button onClick={close} size="sm" type="button" variant="ghost">
              Cancel
            </Button>
            <Button
              disabled={draft.status !== "ready" || saving}
              size="sm"
              type="submit"
            >
              Link
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
};

/** Rows for the panel's "Linked" section, plus "+ Link". */
export const LinkedList = ({
  links,
  onAddLink,
  onRestoreLink,
  onUnlink,
}: LinkActions & { links: ResolvedLink[] }) => {
  const unlink = useCallback(
    async (id: string) => {
      const link = links.find((item) => item.link.id === id)?.link;
      if (!(link && (await onUnlink(id)))) {
        return;
      }
      toast(`Unlinked ${link.ref}`, {
        action: { label: "Undo", onClick: () => onRestoreLink(id) },
      });
    },
    [links, onRestoreLink, onUnlink]
  );
  return (
    <ul className="flex flex-col gap-px">
      {links.length === 0 ? (
        <li className="text-fg-3 px-4 py-1.5 text-sm">Nothing linked yet.</li>
      ) : (
        links.map((item) => (
          <LinkRow item={item} key={item.link.id} onUnlink={unlink} />
        ))
      )}
      <li className="mx-1">
        <AddLinkPopover links={links} onAddLink={onAddLink} />
      </li>
    </ul>
  );
};

/** Collapsed-rail tiles: one per link, opening it in a new tab. */
export const RailLinks = ({ links }: { links: ResolvedLink[] }) => (
  <ul aria-label="Linked" className="flex flex-col items-center gap-0.5">
    {links.map((item) => {
      const state = stateOf(item);
      return (
        <li key={item.link.id}>
          <Tooltip>
            <TooltipTrigger asChild>
              <a
                aria-label={`${item.link.title}, ${linkLabel(item.link)} ${item.link.ref} (opens in a new tab)`}
                className="hover:bg-surface-2 grid size-9 place-items-center rounded-md outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
                href={item.link.url}
                rel="noopener noreferrer"
                target="_blank"
              >
                <LinkGlyph item={item} size={22} />
              </a>
            </TooltipTrigger>
            <TooltipContent side="left" sideOffset={8}>
              {linkLabel(item.link)} {item.link.ref}
              {state ? ` · ${state.label}` : ""}
            </TooltipContent>
          </Tooltip>
        </li>
      );
    })}
  </ul>
);
