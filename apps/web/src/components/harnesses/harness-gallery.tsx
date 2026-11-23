import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { useState } from "react";
import {
  HarnessPreview,
  previewCaption,
} from "#/components/harnesses/harness-previews.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import type { HarnessDefinition } from "#/lib/harness-types.ts";

const navButton =
  "absolute top-1/2 -translate-y-1/2 rounded-full bg-background/90 shadow-pop backdrop-blur transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100";

/** Preview carousel (APG carousel pattern: buttons + slide picker). */
export const HarnessGallery = ({ harness }: { harness: HarnessDefinition }) => {
  const slides = harness.previews;
  const [index, setIndex] = useState(0);
  const count = slides.length;
  const show = (next: number) => () => setIndex((next + count) % count);
  const current = slides[index];
  if (!current) {
    return null;
  }

  return (
    <section
      aria-label={`${harness.name} previews`}
      aria-roledescription="carousel"
    >
      <div className="group bg-sunken relative overflow-clip rounded-xl border">
        <div
          className="ease-out-quint flex transition-transform duration-500 motion-reduce:transition-none"
          style={{ transform: `translateX(-${index * 100}%)` }}
        >
          {slides.map((kind, slideIndex) => (
            <figure
              aria-label={`${slideIndex + 1} of ${count}: ${previewCaption[kind]}`}
              aria-roledescription="slide"
              className="m-0 aspect-[16/10] w-full shrink-0 p-4 max-sm:p-3"
              inert={slideIndex !== index}
              key={kind}
            >
              <HarnessPreview harness={harness} kind={kind} />
            </figure>
          ))}
        </div>
        {count > 1 ? (
          <>
            <Button
              aria-label="Previous preview"
              className={cn(navButton, "left-2")}
              onClick={show(index - 1)}
              size="icon-sm"
              variant="ghost"
            >
              <Icon icon={ArrowLeft01Icon} />
            </Button>
            <Button
              aria-label="Next preview"
              className={cn(navButton, "right-2")}
              onClick={show(index + 1)}
              size="icon-sm"
              variant="ghost"
            >
              <Icon icon={ArrowRight01Icon} />
            </Button>
          </>
        ) : null}
      </div>
      <div className="mt-2 flex items-center gap-3">
        <p aria-live="polite" className="text-fg-2 min-w-0 flex-1 text-sm">
          {previewCaption[current]}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {slides.map((kind, slideIndex) => (
            <button
              aria-current={slideIndex === index ? "true" : undefined}
              aria-label={`Show preview ${slideIndex + 1}: ${previewCaption[kind]}`}
              className="group/dot grid size-5 place-items-center rounded-full outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]"
              key={kind}
              onClick={show(slideIndex)}
              type="button"
            >
              <span
                className={cn(
                  "ease-out-quint block h-1.5 rounded-full transition-all duration-300",
                  slideIndex === index
                    ? "bg-foreground w-4"
                    : "bg-border-strong group-hover/dot:bg-fg-4 w-1.5"
                )}
              />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
