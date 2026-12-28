import type {
  PlainAgent,
  PlainChange,
  PlainDetail,
  PlainFact,
} from "@handoff/backend/convex/approvalPlain";
import { isLongText } from "@handoff/backend/convex/approvalPlain";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useCallback, useId, useState } from "react";
import { RoleAvatar } from "#/components/agent-roles/role-avatar.tsx";
import { InlineMarkdown } from "#/components/markdown.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { PlainApproval } from "#/lib/approval-summary.ts";
import { FACT_ICONS } from "#/lib/approval-summary.ts";

// An approval in plain words (approvalPlain.ts), wherever it shows: the
// question, one sentence, a few facts, for an update only what changes, and
// the technical values behind a closed "Details". DESIGN.md: borders over
// shadows, typography carries hierarchy, monospace only for real code.

const LINK_BUTTON =
  "text-fg-3 hover:text-foreground rounded-sm text-xs font-medium outline-none transition-colors focus-visible:shadow-[0_0_0_2px_var(--ring)]";

/** A toggle's chevron, turned while open. */
const Chevron = ({ open }: { open: boolean }) => (
  <Icon
    aria-hidden="true"
    className={cn(
      "ease-out-quint size-3 shrink-0 transition-transform duration-200",
      open && "rotate-90"
    )}
    icon={ArrowRight01Icon}
  />
);

/** Long text clamped to three lines, with "Show more". */
export const ShowMoreText = ({
  className,
  text,
}: {
  className?: string;
  text: string;
}) => {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const long = isLongText(text);
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5">
      <span
        className={cn(
          "[overflow-wrap:anywhere] whitespace-pre-line",
          long && !open && "line-clamp-3",
          className
        )}
      >
        {text}
      </span>
      {long ? (
        <button className={LINK_BUTTON} onClick={toggle} type="button">
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </span>
  );
};

/** "spending money, posting anything, deleting things, +1 more". */
const FactItems = ({ items }: { items: readonly string[] }) => {
  const [all, setAll] = useState(false);
  const showAll = useCallback(() => setAll(true), []);
  const shown = all ? items : items.slice(0, 3);
  const rest = items.length - shown.length;
  return (
    <span className="text-foreground">
      {shown.join(", ")}
      {rest > 0 ? (
        <>
          {", "}
          <button
            aria-label={`Show ${rest} more`}
            className={cn(LINK_BUTTON, "text-sm")}
            onClick={showAll}
            type="button"
          >
            +{rest} more
          </button>
        </>
      ) : null}
    </span>
  );
};

const FactRow = ({ fact }: { fact: PlainFact }) => (
  <li className="flex min-w-0 items-start gap-2 text-sm leading-[1.5]">
    <Icon
      aria-hidden="true"
      className={cn(
        "mt-[3px] size-3.5 shrink-0",
        fact.icon === "warning" ? "text-amber" : "text-fg-3"
      )}
      icon={FACT_ICONS[fact.icon]}
    />
    <span className="min-w-0">
      <span className="text-fg-3">{fact.label}: </span>
      <FactItems items={fact.items} />
    </span>
  </li>
);

const BEFORE_AFTER = ["Before", "After"] as const;

const BeforeAfter = ({ change }: { change: PlainChange }) => (
  <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
    {BEFORE_AFTER.map((label) => (
      <div
        className="bg-sunken min-w-0 rounded-md border px-2.5 py-2"
        key={label}
      >
        <p className="text-fg-3 text-2xs mb-0.5 font-semibold tracking-[0.06em] uppercase">
          {label}
        </p>
        <ShowMoreText
          className="text-fg-2 text-sm"
          text={
            (label === "Before" ? change.before : change.after) ?? "Nothing"
          }
        />
      </div>
    ))}
  </div>
);

const ChangeRow = ({ change }: { change: PlainChange }) => {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const id = useId();
  const comparable = change.before !== undefined || change.after !== undefined;
  return (
    <li className="text-sm leading-[1.5]">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className="bg-brand mt-[7px] size-1.5 shrink-0 self-start rounded-full" />
        <span className="min-w-0 flex-1">{change.text}</span>
        {comparable ? (
          <button
            aria-controls={id}
            aria-expanded={open}
            className={cn(LINK_BUTTON, "flex items-center gap-1")}
            onClick={toggle}
            type="button"
          >
            {open ? "Hide" : "Before and after"}
            <Chevron open={open} />
          </button>
        ) : null}
      </span>
      {comparable ? (
        <Collapse className="pl-3.5" id={id} open={open}>
          <BeforeAfter change={change} />
        </Collapse>
      ) : null}
    </li>
  );
};

const DetailValue = ({ detail }: { detail: PlainDetail }) =>
  detail.code ? (
    <code className="bg-surface-2 rounded-xs px-1 font-mono text-[12px] [overflow-wrap:anywhere]">
      {detail.value}
    </code>
  ) : (
    <ShowMoreText text={detail.value} />
  );

/** The technical values, closed until asked for. */
const Details = ({ details }: { details: readonly PlainDetail[] }) => {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((current) => !current), []);
  const id = useId();
  if (details.length === 0) {
    return null;
  }
  return (
    <div>
      <button
        aria-controls={id}
        aria-expanded={open}
        className={cn(LINK_BUTTON, "flex items-center gap-1")}
        onClick={toggle}
        type="button"
      >
        Details
        <Chevron open={open} />
      </button>
      <Collapse id={id} open={open}>
        <dl className="bg-sunken divide-divider mt-1.5 flex flex-col divide-y rounded-lg border text-sm">
          {details.map((detail) => (
            <div
              className="grid gap-x-3 gap-y-0.5 px-3 py-2 sm:grid-cols-[9.5rem_1fr]"
              key={detail.label}
            >
              <dt className="text-fg-3">{detail.label}</dt>
              <dd className="min-w-0">
                <DetailValue detail={detail} />
                {detail.was === undefined ? null : (
                  <span className="text-fg-3 mt-0.5 block text-xs [overflow-wrap:anywhere]">
                    Was: {detail.was}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </Collapse>
    </div>
  );
};

interface ApprovalSummaryProps {
  /** Who asks, for the note in their own words ("Handoff says: …"). */
  authorName?: string;
  plain: PlainApproval;
  /** `page`: the Inbox reading pane (a larger headline). */
  size?: "card" | "page";
}

/** One proposed agent: its mark, name and job in a line. */
const AgentMiniCard = ({ agent }: { agent: PlainAgent }) => (
  <li className="border-border bg-card flex min-w-0 items-start gap-2.5 rounded-md border px-2.5 py-2">
    <RoleAvatar role={{ name: agent.name }} size="md" />
    <div className="min-w-0">
      <p className="truncate text-sm font-medium">{agent.name}</p>
      {agent.purpose ? (
        <p className="text-fg-2 line-clamp-2 text-xs leading-[1.5]">
          {agent.purpose}
        </p>
      ) : null}
    </div>
  </li>
);

export const ApprovalSummary = ({
  authorName,
  plain,
  size = "card",
}: ApprovalSummaryProps) => (
  <div className="flex flex-col gap-2.5">
    <div>
      <h3
        className={cn(
          "font-semibold tracking-[-0.01em] [overflow-wrap:anywhere]",
          size === "page" ? "text-md" : "text-base"
        )}
      >
        <InlineMarkdown text={plain.headline} />
      </h3>
      {plain.sentence ? (
        <p className="text-fg-2 mt-0.5 text-sm leading-[1.55]">
          <InlineMarkdown text={plain.sentence} />
        </p>
      ) : null}
    </div>
    {plain.agents.length > 0 ? (
      <ul
        aria-label="New agents"
        className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
      >
        {plain.agents.map((agent) => (
          <AgentMiniCard agent={agent} key={agent.name} />
        ))}
      </ul>
    ) : null}
    {plain.facts.length > 0 ? (
      <ul className="flex flex-col gap-1">
        {plain.facts.map((fact) => (
          <FactRow fact={fact} key={fact.label} />
        ))}
      </ul>
    ) : null}
    {plain.changes.length > 0 ? (
      <ul aria-label="What changes" className="flex flex-col gap-1">
        {plain.changes.map((change) => (
          <ChangeRow change={change} key={change.text} />
        ))}
      </ul>
    ) : null}
    {plain.note ? (
      <p className="text-fg-2 border-border-strong border-l-2 pl-2.5 text-sm leading-[1.55]">
        <span className="text-fg-3">{authorName ?? "The agent"} says: </span>
        <InlineMarkdown text={plain.note} />
      </p>
    ) : null}
    <Details details={plain.details} />
  </div>
);
