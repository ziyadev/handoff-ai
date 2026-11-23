import { cn } from "cn";
import { CtaButtons } from "#/components/landing/cta-buttons.tsx";
import { CONTAINER, H2 } from "#/components/landing/section.tsx";

export const ClosingCta = () => (
  <section aria-labelledby="closing-title" className="bg-sunken border-t">
    <div
      className={cn(
        CONTAINER,
        "flex flex-col items-center gap-4 py-20 text-center max-sm:py-14"
      )}
    >
      <h2 className={H2} id="closing-title">
        Hand off your first thread.
      </h2>
      <p className="text-md text-fg-2 max-w-[520px] leading-[1.55] text-pretty">
        Connect a repository and a harness, describe the change, and watch the
        board move.
      </p>
      <CtaButtons className="mt-2" />
    </div>
  </section>
);
