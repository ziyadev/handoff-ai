import { api } from "@handoff/backend/convex/_generated/api";
import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type {
  BlockAction,
  BlockButton,
  UiBlock,
} from "@handoff/backend/convex/uiBlockModel";
import {
  CheckmarkCircle02Icon,
  LinkSquare01Icon,
} from "@hugeicons/core-free-icons";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useArtifactPanel } from "#/components/artifacts/artifact-panel-context.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog.tsx";
import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import { openPath, useFileUrl } from "#/lib/local-files.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { openApp, openUrl, systemPower } from "#/lib/ui-actions.ts";
import type { ConfirmCopy } from "#/lib/ui-blocks.ts";
import { buttonHint, confirmCopy, hostOf } from "#/lib/ui-blocks.ts";

// UI blocks under an agent's message (@handoff/backend uiBlockModel.ts):
// the next step as a button, quick replies, a short summary, a small table,
// a checklist, images, a link. Declarative and checked on the server; drawn
// only with the app's own components, never the agent's HTML. Nothing runs
// until a person clicks, and what can't be undone (shut down, restart, an
// action the agent's "Ask me first" list covers) asks first, saying exactly
// what will happen.

interface BlockContext {
  /** A Home chat (replies go through chats.send). */
  chat: boolean;
  threadId: Id<"threads"> | undefined;
}

export type ActionResult = { ok: true } | { message: string; ok: false };

/** Runs a button's action; every path ends in a result the button reports. */
const useRunAction = ({ chat, threadId }: BlockContext) => {
  const panel = useArtifactPanel();
  const navigate = useNavigate();
  const sendMessage = useMutation(api.threads.sendMessage);
  const sendChat = useMutation(api.chats.send);
  const runNow = useMutation(api.routines.runNow);
  const reply = useCallback(
    async (text: string): Promise<ActionResult> => {
      if (!threadId) {
        return { message: "Open the conversation to reply.", ok: false };
      }
      if (chat) {
        await sendChat({ chatId: threadId, text });
      } else {
        await sendMessage({ threadId, body: text });
      }
      return { ok: true };
    },
    [chat, sendChat, sendMessage, threadId]
  );
  return useCallback(
    async (action: BlockAction): Promise<ActionResult> => {
      switch (action.kind) {
        case "open_artifact":
          if (panel) {
            panel.open({ artifactId: action.artifactId });
          } else {
            await navigate({
              params: { artifactId: action.artifactId },
              to: "/artifacts/$artifactId",
            });
          }
          return { ok: true };
        case "open_file":
        case "open_folder":
          return await openPath(action.path);
        case "open_url":
          return await openUrl(action.url);
        case "open_app":
          return await openApp(action.app);
        case "run_routine": {
          const run = await runNow({ routineId: action.routineId });
          toast.success(`Started "${action.name}" (${run.key}).`);
          return { ok: true };
        }
        case "reply":
          return await reply(action.text);
        default:
          return await systemPower(action.action);
      }
    },
    [navigate, panel, reply, runNow]
  );
};

const ConfirmDialog = ({
  copy,
  onCancel,
  onConfirm,
}: {
  copy: ConfirmCopy | null;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        onCancel();
      }
    },
    [onCancel]
  );
  return (
    <AlertDialog onOpenChange={onOpenChange} open={copy !== null}>
      <AlertDialogContent data-block-confirm>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={
              copy?.destructive
                ? undefined
                : buttonVariants({ variant: "default" })
            }
            onClick={onConfirm}
          >
            {copy?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const BlockButtonView = ({
  button,
  run,
}: {
  button: BlockButton;
  run: (action: BlockAction) => Promise<ActionResult>;
}) => {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<ConfirmCopy | null>(null);
  const execute = useCallback(async () => {
    setBusy(true);
    try {
      const result = await run(button.action);
      if (!result.ok) {
        toast.error(result.message);
      }
    } catch (error) {
      toast.error(threadErrorMessage(error, "Couldn't do that. Try again."));
    } finally {
      setBusy(false);
    }
  }, [button.action, run]);
  const onClick = useCallback(() => {
    const copy = confirmCopy(button);
    if (copy) {
      setAsking(copy);
      return;
    }
    execute().catch(() => undefined);
  }, [button, execute]);
  const onCancel = useCallback(() => setAsking(null), []);
  const onConfirm = useCallback(() => {
    setAsking(null);
    execute().catch(() => undefined);
  }, [execute]);
  const power = button.action.kind === "power";
  let variant: "default" | "secondary" | "destructive-ghost" = "secondary";
  if (power) {
    variant = "destructive-ghost";
  } else if (button.style === "primary") {
    variant = "default";
  }
  return (
    <>
      <Button
        data-block-action={button.action.kind}
        disabled={busy}
        onClick={onClick}
        size="sm"
        title={buttonHint(button.action)}
        variant={variant}
      >
        {button.label}
      </Button>
      <ConfirmDialog copy={asking} onCancel={onCancel} onConfirm={onConfirm} />
    </>
  );
};

const ChoiceChip = ({
  disabled,
  onPick,
  option,
}: {
  disabled: boolean;
  onPick: (option: string) => void;
  option: string;
}) => {
  const onClick = useCallback(() => onPick(option), [onPick, option]);
  return (
    <button
      className="bg-background hover:bg-surface-2 h-7 rounded-full border px-3 text-sm transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)] disabled:opacity-45"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {option}
    </button>
  );
};

const Choices = ({
  block,
  run,
}: {
  block: Extract<UiBlock, { type: "choices" }>;
  run: (action: BlockAction) => Promise<ActionResult>;
}) => {
  const [picked, setPicked] = useState<string | null>(null);
  const onPick = useCallback(
    async (option: string) => {
      setPicked(option);
      const result = await run({ kind: "reply", text: option });
      if (!result.ok) {
        setPicked(null);
        toast.error(result.message);
      }
    },
    [run]
  );
  return (
    <div className="flex flex-col gap-1.5">
      {block.prompt ? (
        <p className="text-fg-2 text-sm">{block.prompt}</p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {block.options.map((option) => (
          <ChoiceChip
            disabled={picked !== null}
            key={option}
            onPick={onPick}
            option={option}
          />
        ))}
      </div>
    </div>
  );
};

const Summary = ({
  block,
}: {
  block: Extract<UiBlock, { type: "summary" }>;
}) => (
  <section className="bg-card max-w-[480px] rounded-lg border px-3.5 py-2.5">
    {block.title ? (
      <h4 className="mb-1.5 text-sm font-semibold">{block.title}</h4>
    ) : null}
    <dl className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      {block.items.map((item) => (
        <div className="contents" key={item.label}>
          <dt className="text-fg-3">{item.label}</dt>
          <dd className="font-medium [overflow-wrap:anywhere]">{item.value}</dd>
        </div>
      ))}
    </dl>
  </section>
);

const SmallTable = ({
  block,
}: {
  block: Extract<UiBlock, { type: "table" }>;
}) => (
  <section className="flex max-w-full flex-col gap-1.5">
    {block.title ? (
      <h4 className="text-sm font-semibold">{block.title}</h4>
    ) : null}
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            {block.columns.map((column) => (
              <th
                className="border-divider text-fg-2 h-8 border-b px-2.5 text-left text-xs font-medium"
                key={column}
                scope="col"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a block's rows never change
            <tr key={index}>
              {block.columns.map((column, at) => (
                <td
                  className="border-divider h-8 border-b px-2.5 last:border-r-0"
                  key={column}
                >
                  {row[at] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
);

const Checklist = ({
  block,
}: {
  block: Extract<UiBlock, { type: "checklist" }>;
}) => {
  const done = block.items.filter((item) => item.done).length;
  return (
    <section className="flex max-w-[480px] flex-col gap-1.5">
      <div className="flex items-center gap-2">
        {block.title ? (
          <h4 className="text-sm font-semibold">{block.title}</h4>
        ) : null}
        <span className="text-fg-3 text-xs tabular-nums">
          {done} of {block.items.length}
        </span>
      </div>
      <ul className="flex flex-col gap-1">
        {block.items.map((item) => (
          <li className="flex items-center gap-2 text-sm" key={item.label}>
            <span
              aria-hidden="true"
              className={cn(
                "grid size-4 shrink-0 place-items-center rounded-full border-[1.5px]",
                item.done
                  ? "bg-green border-green text-white"
                  : "border-border-strong"
              )}
            >
              {item.done ? (
                <Icon className="size-2.5" icon={CheckmarkCircle02Icon} />
              ) : null}
            </span>
            <span className={cn(item.done && "text-fg-3 line-through")}>
              {item.label}
            </span>
            <span className="sr-only">{item.done ? "(done)" : "(to do)"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
};

const StripImage = ({
  image,
}: {
  image: Extract<UiBlock, { type: "images" }>["images"][number];
}) => {
  const local = useFileUrl(image.path ?? "");
  const src = image.path ? local : image.url;
  const name = image.caption ?? image.path ?? image.url ?? "Image";
  return (
    <figure className="flex w-[140px] shrink-0 flex-col gap-1">
      {src ? (
        <img
          alt={name}
          className="bg-surface-2 aspect-[4/3] w-full rounded-md border object-cover"
          height={105}
          src={src}
          width={140}
        />
      ) : (
        <div className="bg-surface-2 aspect-[4/3] w-full rounded-md border" />
      )}
      {image.caption ? (
        <figcaption className="text-fg-3 truncate text-xs">
          {image.caption}
        </figcaption>
      ) : null}
    </figure>
  );
};

const LinkCard = ({
  block,
  run,
}: {
  block: Extract<UiBlock, { type: "link" }>;
  run: (action: BlockAction) => Promise<ActionResult>;
}) => {
  const onClick = useCallback(async () => {
    const result = await run({ kind: "open_url", url: block.url });
    if (!result.ok) {
      toast.error(result.message);
    }
  }, [block.url, run]);
  return (
    <button
      className="bg-card hover:border-border-strong flex max-w-[420px] items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
      onClick={onClick}
      type="button"
    >
      <Icon
        className="text-fg-4 mt-0.5 size-4 shrink-0"
        icon={LinkSquare01Icon}
      />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{block.title}</span>
        {block.description ? (
          <span className="text-fg-2 line-clamp-2 text-xs">
            {block.description}
          </span>
        ) : null}
        <span className="text-fg-3 text-xs">{hostOf(block.url)}</span>
      </span>
    </button>
  );
};

const Block = ({
  block,
  run,
}: {
  block: UiBlock;
  run: (action: BlockAction) => Promise<ActionResult>;
}) => {
  switch (block.type) {
    case "buttons":
      return (
        <div className="flex flex-wrap gap-1.5">
          {block.buttons.map((button) => (
            <BlockButtonView
              button={button}
              key={`${button.label}-${button.action.kind}`}
              run={run}
            />
          ))}
        </div>
      );
    case "choices":
      return <Choices block={block} run={run} />;
    case "summary":
      return <Summary block={block} />;
    case "table":
      return <SmallTable block={block} />;
    case "checklist":
      return <Checklist block={block} />;
    case "images":
      return (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {block.images.map((image) => (
            <StripImage image={image} key={image.path ?? image.url} />
          ))}
        </div>
      );
    default:
      return <LinkCard block={block} run={run} />;
  }
};

/** The blocks, given what a click does (tests pass their own `run`). */
export const UiBlocksView = ({
  blocks,
  run,
}: {
  blocks: UiBlock[];
  run: (action: BlockAction) => Promise<ActionResult>;
}) => (
  <div className="mt-2 flex flex-col gap-2.5" data-ui-blocks>
    {blocks.map((block, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a message's blocks never reorder
      <Block block={block} key={index} run={run} />
    ))}
  </div>
);

const ConnectedBlocks = ({
  blocks,
  chat,
  threadId,
}: {
  blocks: UiBlock[];
  chat: boolean;
  threadId: Id<"threads"> | undefined;
}) => {
  const run = useRunAction({ chat, threadId });
  return <UiBlocksView blocks={blocks} run={run} />;
};

export const UiBlocks = ({
  blocks,
  chat,
  threadId,
}: {
  blocks?: UiBlock[];
  chat: boolean;
  threadId: Id<"threads"> | undefined;
}) =>
  blocks && blocks.length > 0 ? (
    <ConnectedBlocks blocks={blocks} chat={chat} threadId={threadId} />
  ) : null;
