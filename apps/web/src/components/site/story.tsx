import type { MarkId } from "@handoff/backend/convex/marks/stored";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { WIDE } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import { useInView } from "#/components/site/use-in-view.ts";

interface Chapter {
  body: string;
  id: MarkId;
  key: string;
  state: MarkState;
  title: string;
}

const CHAPTERS: readonly Chapter[] = [
  {
    key: "plan",
    id: "handoff",
    state: "thinking",
    title: "Handoff makes the plan.",
    body: "It reads your sentence and your code, splits the job into steps and picks an agent for each one. If something is unclear, it asks you once.",
  },
  {
    key: "find",
    id: "investigator",
    state: "working",
    title: "Investigator finds the cause.",
    body: "It goes through logs, errors and code until it can point at the line, then writes down the evidence for the others.",
  },
  {
    key: "fix",
    id: "fixer",
    state: "working",
    title: "Fixer writes the change.",
    body: "On its own branch, in its own copy of the code. Open its session and watch it work, or message it and it picks that up next.",
  },
  {
    key: "test",
    id: "tests",
    state: "working",
    title: "Test writer makes it stick.",
    body: "It proves the bug was there, proves it's gone, and leaves the test behind so it can't come back quietly.",
  },
  {
    key: "review",
    id: "reviewer",
    state: "working",
    title: "Reviewer tries to say no.",
    body: "A second pair of eyes that didn't write the code. What it finds goes back to Fixer before it ever reaches you.",
  },
  {
    key: "done",
    id: "handoff",
    state: "done",
    title: "You get a pull request.",
    body: "On GitHub, where you already review. The whole story stays in one thread: who did what, why, and for how much.",
  },
];

const ChapterText = ({
  chapter,
  index,
  isActive,
  onEnter,
}: {
  chapter: Chapter;
  index: number;
  isActive: boolean;
  onEnter: (index: number) => void;
}) => {
  const item = useRef<HTMLLIElement>(null);
  const isHere = useInView(item, "-50% 0px -49% 0px");
  useEffect(() => {
    if (isHere) {
      onEnter(index);
    }
  }, [index, isHere, onEnter]);
  return (
    <li
      className="nav:min-h-[78vh] flex flex-col justify-center py-10"
      ref={item}
    >
      <div className="nav:hidden mb-7 w-[min(58vw,260px)]">
        <Character id={chapter.id} state={chapter.state} />
      </div>
      <h3
        className={cn(
          "site-title text-balance transition-opacity duration-300",
          !isActive && "nav:opacity-35"
        )}
      >
        {chapter.title}
      </h3>
      <p
        className={cn(
          "site-lead mt-6 max-w-[27em] font-[450] text-pretty transition-opacity duration-300",
          !isActive && "nav:opacity-35"
        )}
      >
        {chapter.body}
      </p>
    </li>
  );
};

/** One job, told by the characters who do it; the stage changes as you read. */
export const Story = () => {
  const [active, setActive] = useState(0);
  const chapter = CHAPTERS[active] ?? CHAPTERS[0];
  return (
    <section
      aria-labelledby="story-title"
      className="site-band site-orange scroll-mt-14"
      id="how"
    >
      <h2 className="sr-only" id="story-title">
        How one job moves through the crew
      </h2>
      <div
        className={cn(
          WIDE,
          "nav:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] grid gap-x-16 max-sm:py-8"
        )}
      >
        <div className="max-nav:hidden">
          <div className="sticky top-14 flex h-[calc(100dvh-3.5rem)] items-center">
            {chapter ? (
              <div className="site-swap w-[min(100%,74vh)]" key={chapter.key}>
                <Character id={chapter.id} state={chapter.state} />
              </div>
            ) : null}
          </div>
        </div>
        <ol className="nav:py-[8vh]">
          {CHAPTERS.map((each, index) => (
            <ChapterText
              chapter={each}
              index={index}
              isActive={index === active}
              key={each.key}
              onEnter={setActive}
            />
          ))}
        </ol>
      </div>
    </section>
  );
};
