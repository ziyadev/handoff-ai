import { useCallback, useState } from "react";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import type { CastMember } from "#/components/site/cast.ts";
import { CAST_LIST } from "#/components/site/cast.ts";
import { Character } from "#/components/site/character.tsx";

interface CastButtonProps {
  isPicked: boolean;
  member: CastMember;
  onPick: (member: CastMember) => void;
  /** What a woken character does. */
  state: MarkState;
}

const CastButton = ({ isPicked, member, onPick, state }: CastButtonProps) => {
  const [isAwake, setIsAwake] = useState(false);
  const pick = useCallback(() => onPick(member), [member, onPick]);
  const wake = useCallback(() => {
    setIsAwake(true);
    onPick(member);
  }, [member, onPick]);
  const rest = useCallback(() => setIsAwake(false), []);
  return (
    <button
      aria-label={`${member.name}: ${member.job}`}
      aria-pressed={isPicked}
      className="rounded-2xl p-[14%]"
      onBlur={rest}
      onClick={pick}
      onFocus={wake}
      onPointerEnter={wake}
      onPointerLeave={rest}
      type="button"
    >
      <Character id={member.id} state={isAwake || isPicked ? state : "idle"} />
    </button>
  );
};

/** The whole cast; touching one wakes it up and says what it does. */
export const CastGrid = ({ state = "working" }: { state?: MarkState }) => {
  const [picked, setPicked] = useState<CastMember>(
    () => CAST_LIST[1] as CastMember
  );
  return (
    <div>
      <div className="flex min-h-16 flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[var(--site-line)] pb-4">
        <p className="site-heading text-balance">{picked.name}</p>
        <p className="site-lead text-pretty text-[var(--site-soft)]">
          {picked.job}
        </p>
      </div>
      <ul className="nav:grid-cols-8 -mx-3 mt-6 grid grid-cols-4 sm:grid-cols-6">
        {CAST_LIST.map((member) => (
          <li className="grid min-w-0" key={member.id}>
            <CastButton
              isPicked={member.id === picked.id}
              member={member}
              onPick={setPicked}
              state={state}
            />
          </li>
        ))}
      </ul>
    </div>
  );
};
