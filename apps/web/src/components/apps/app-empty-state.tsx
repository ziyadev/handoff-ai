import {
  Alert02Icon,
  ComputerIcon,
  PlusSignIcon,
  RefreshIcon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { AppEmpty } from "#/lib/app-empty.ts";
import { integrationName, singularOf } from "#/lib/app-empty.ts";
import type { WordOf } from "#/lib/app-words.ts";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { AppIconTile } from "./app-icon.tsx";

// An app with nothing to show yet (lib/app-empty.ts): what it is, why it's
// empty, and one obvious next step. On top of the app, which stays usable
// underneath (its form, its pages), and gone once there's data.

interface Copy {
  action: ReactNode;
  text: string;
  title: string;
  tone: "neutral" | "warning";
}

export interface AppEmptyStateProps {
  app: { accent: string; description: string; icon: string; name: string };
  askLabel?: string;
  empty: AppEmpty;
  /** Add the first record (the app's own form); absent: it has none. */
  onAddFirst?: () => void;
  /** Open "Ask an agent" with a prefilled prompt; absent: not offered. */
  onAsk?: () => void;
  /** Read the computer again, or sync an integration now. */
  onRefresh?: () => void;
  /** Handoff's words in the app's language; absent: English. */
  word?: WordOf;
}

const AskButton = ({
  label,
  onAsk,
}: {
  label: string;
  onAsk: (() => void) | undefined;
}) =>
  onAsk ? (
    <Button onClick={onAsk} size="sm" variant="secondary">
      <Icon icon={SparklesIcon} />
      {label}
    </Button>
  ) : null;

/** The records copy in another language: plainer, no English grammar. */
const translatedRecordsCopy = (
  empty: Extract<AppEmpty, { kind: "records" }>,
  props: AppEmptyStateProps,
  word: WordOf
): Copy => ({
  tone: "neutral",
  title: word("emptyTitle", { label: empty.label }),
  text: word("emptyText"),
  action: (
    <>
      {props.onAddFirst ? (
        <Button onClick={props.onAddFirst} size="sm">
          <Icon icon={PlusSignIcon} />
          {word("addFirst")}
        </Button>
      ) : null}
      <AskButton label={word("askFill")} onAsk={props.onAsk} />
    </>
  ),
});

const recordsCopy = (
  empty: Extract<AppEmpty, { kind: "records" }>,
  props: AppEmptyStateProps
): Copy => {
  if (props.word) {
    return translatedRecordsCopy(empty, props, props.word);
  }
  const one = singularOf(empty.label);
  const ask = (
    <AskButton
      label={props.askLabel ?? "Ask an agent to fill it"}
      onAsk={props.onAsk}
    />
  );
  return {
    tone: "neutral",
    title: `No ${empty.label.toLowerCase()} yet`,
    text: props.onAddFirst
      ? `Add your first ${one} here, or ask an agent to fill it in from a list, a spreadsheet or a photo.`
      : "Ask an agent to fill it in from a list, a spreadsheet or a photo.",
    action: (
      <>
        {props.onAddFirst ? (
          <Button onClick={props.onAddFirst} size="sm">
            <Icon icon={PlusSignIcon} />
            {`Add the first ${one}`}
          </Button>
        ) : null}
        {ask}
      </>
    ),
  };
};

const computerCopy = (
  empty: Extract<AppEmpty, { kind: "computer" }>,
  props: AppEmptyStateProps
): Copy => {
  if (empty.problem === "failed") {
    return {
      tone: "warning",
      title: "Couldn't read this computer",
      text: empty.message || "Something went wrong reading it.",
      action: props.onRefresh ? (
        <Button onClick={props.onRefresh} size="sm" variant="secondary">
          <Icon icon={RefreshIcon} />
          Try again
        </Button>
      ) : null,
    };
  }
  return {
    tone: "neutral",
    title: "This app shows one computer",
    text: "Its numbers come from the computer running the Handoff desktop app, so there's nothing to show here. Open Handoff on that computer to see it live.",
    action: IS_DESKTOP ? null : (
      <Button asChild size="sm" variant="secondary">
        {/* A plain link: the download page is the public site's, not the app's. */}
        <a href="/download">
          <Icon icon={ComputerIcon} />
          Get the desktop app
        </a>
      </Button>
    ),
  };
};

const integrationCopy = (
  empty: Extract<AppEmpty, { kind: "integration" }>,
  props: AppEmptyStateProps
): Copy => {
  const name = integrationName(empty.integration);
  return {
    tone: "neutral",
    title: `Nothing from ${name} yet`,
    text: `An agent brings this in from ${name}. Sync now to fill it; if ${name} isn't connected, the agent asks you to connect it.`,
    action: props.onRefresh ? (
      <Button onClick={props.onRefresh} size="sm">
        <Icon icon={RefreshIcon} />
        Sync now
      </Button>
    ) : null,
  };
};

const copyOf = (props: AppEmptyStateProps): Copy => {
  const { empty } = props;
  if (empty.kind === "computer") {
    return computerCopy(empty, props);
  }
  if (empty.kind === "integration") {
    return integrationCopy(empty, props);
  }
  return recordsCopy(empty, props);
};

/** What the app is, why it's empty and what to do (one card on top). */
export const AppEmptyState = (props: AppEmptyStateProps) => {
  const { app, empty } = props;
  const copy = copyOf(props);
  return (
    <section
      aria-label={copy.title}
      className="bg-card flex items-start gap-3.5 rounded-xl border p-4 max-sm:flex-col"
      data-app-empty={empty.kind === "computer" ? empty.problem : empty.kind}
    >
      {copy.tone === "warning" ? (
        <span className="text-amber grid size-10 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--amber)_12%,transparent)] [&_svg]:size-5">
          <Icon icon={Alert02Icon} />
        </span>
      ) : (
        <AppIconTile accent={app.accent} icon={app.icon} size="lg" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="text-md font-semibold tracking-[-0.01em]">
          {copy.title}
        </h2>
        <p className="text-fg-2 text-sm">
          <span className="text-foreground">{app.description}</span> {copy.text}
        </p>
        {copy.action ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {copy.action}
          </div>
        ) : null}
      </div>
    </section>
  );
};
