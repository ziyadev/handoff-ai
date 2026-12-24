import { useCallback, useState } from "react";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { Band, PageIntro } from "#/components/site/band.tsx";
import type { CastMember } from "#/components/site/cast.ts";
import { CAST_LIST } from "#/components/site/cast.ts";
import { Character } from "#/components/site/character.tsx";
import { Closing } from "#/components/site/closing.tsx";

const STATES: readonly { label: string; state: MarkState }[] = [
  { state: "idle", label: "Resting" },
  { state: "thinking", label: "Thinking" },
  { state: "working", label: "Working" },
  { state: "question", label: "Asking you" },
  { state: "waiting", label: "Waiting" },
  { state: "paused", label: "Paused" },
  { state: "error", label: "Stuck" },
  { state: "done", label: "Done" },
];

const StateButton = ({
  isOn,
  label,
  onPick,
  state,
}: {
  isOn: boolean;
  label: string;
  onPick: (state: MarkState) => void;
  state: MarkState;
}) => {
  const pick = useCallback(() => onPick(state), [onPick, state]);
  return (
    <button
      aria-pressed={isOn}
      className="site-button !min-h-11 !px-4.5 !text-[15px]"
      data-quiet={isOn ? undefined : ""}
      onClick={pick}
      type="button"
    >
      {label}
    </button>
  );
};

const Member = ({
  member,
  state,
}: {
  member: CastMember;
  state: MarkState;
}) => (
  <li className="min-w-0">
    <div className="mx-auto w-[78%]">
      <Character id={member.id} state={state} />
    </div>
    <p className="mt-6 text-xl font-semibold tracking-[-0.022em] max-sm:text-lg">
      {member.name}
    </p>
    <p className="mt-0.5 leading-[1.4] text-pretty text-[var(--site-soft)]">
      {member.job}
    </p>
  </li>
);

const HIRING: readonly { body: string; title: string }[] = [
  {
    title: "Name the job",
    body: "“Keeps our Terraform tidy” is a fine job description. Write it like you would for a person.",
  },
  {
    title: "Pick its brain",
    body: "Choose the coding agent and the model. Cheap for chores, strong for hard bugs.",
  },
  {
    title: "Set its limits",
    body: "What it may read, change and open. What it may spend.",
  },
  {
    title: "Give it a face",
    body: "Take one of the twenty-four. It moves with the work wherever the agent shows up.",
  },
];

export const TeamPage = () => {
  const [state, setState] = useState<MarkState>("idle");
  return (
    <PublicShell>
      <PageIntro
        figure={<Character id="investigator" state="working" />}
        lead="Every agent in Handoff is painted with the same brush: black ink and one orange part. The shape tells you who it is. The movement tells you how it's doing."
        title="Twenty-four specialists. Zero stand-ups."
        tone="orange"
      />
      <Band labelledBy="cast-title">
        <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-7">
          <h2 className="site-title text-balance" id="cast-title">
            Tell them what to do.
          </h2>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">What the characters are doing</legend>
            {STATES.map((each) => (
              <StateButton
                isOn={each.state === state}
                key={each.state}
                label={each.label}
                onPick={setState}
                state={each.state}
              />
            ))}
          </fieldset>
        </div>
        <ul className="nav:grid-cols-4 mt-16 grid grid-cols-2 gap-x-8 gap-y-14 max-sm:mt-11 max-sm:gap-x-5 sm:grid-cols-3">
          {CAST_LIST.map((member) => (
            <Member key={member.id} member={member} state={state} />
          ))}
        </ul>
      </Band>
      <Band labelledBy="hire-title" tone="ink">
        <h2 className="site-title max-w-[11em] text-balance" id="hire-title">
          Missing someone? Hire them.
        </h2>
        <ul className="mt-14 grid gap-x-10 gap-y-10 max-sm:mt-10 sm:grid-cols-2">
          {HIRING.map(({ body, title }) => (
            <li
              className="border-t-[1.5px] border-[var(--site-text)] pt-5"
              key={title}
            >
              <h3 className="site-heading text-balance">{title}</h3>
              <p className="site-lead mt-3 max-w-[27em] text-pretty text-[var(--site-soft)]">
                {body}
              </p>
            </li>
          ))}
        </ul>
      </Band>
      <Closing title="They're ready." />
    </PublicShell>
  );
};
