import { cn } from "cn";
import { useRef } from "react";
import { WIDE } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";
import { SiteActions } from "#/components/site/download-actions.tsx";
import { useInView } from "#/components/site/use-in-view.ts";

/** The last band of every page: the mark at work, and the two ways in. */
export const Closing = ({
  title = "Go on. Hand it off.",
}: {
  title?: string;
}) => {
  const band = useRef<HTMLElement>(null);
  const isInView = useInView(band, "-30% 0px");
  return (
    <section
      aria-labelledby="closing-title"
      className="site-band site-orange overflow-clip"
      ref={band}
    >
      <div
        className={cn(
          WIDE,
          "nav:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] grid items-end gap-x-10 pt-28 max-sm:pt-16"
        )}
      >
        <div className="nav:pb-28 pb-12">
          <h2 className="site-display" id="closing-title">
            {title}
          </h2>
          <SiteActions className="mt-10" />
        </div>
        <div className="nav:-mb-[4%] -mb-[8%] w-full max-w-[520px] justify-self-end max-sm:max-w-[70vw]">
          <Character id="handoff" state={isInView ? "working" : "idle"} />
        </div>
      </div>
    </section>
  );
};
