import { cn } from "cn";
import { memo, useEffect, useMemo, useState } from "react";
import { Markdown } from "#/components/markdown.tsx";
import { FadeWords } from "#/components/thread/fade-words.tsx";
import { useSmoothText } from "#/components/thread/use-smooth-text.ts";
import {
  closeOpenMarks,
  createStreamSplitter,
} from "#/lib/streaming-markdown.ts";

/** One block. A finished one never renders again. */
const StreamBlock = memo(
  ({
    caret,
    fading,
    text,
  }: {
    caret: boolean;
    fading: boolean;
    text: string;
  }) => (
    <FadeWords active={fading}>
      <Markdown
        className={caret ? "draft-caret" : undefined}
        text={caret ? closeOpenMarks(text) : text}
      />
    </FadeWords>
  )
);
StreamBlock.displayName = "StreamBlock";

/** The last words finish fading in before the plain text takes over. */
const SETTLE_MS = 220;

/**
 * Markdown as it is being written: revealed at an even pace, new words fading
 * in. Only the block at the end is parsed and rendered again, so a chunk costs
 * the same at any length.
 */
export const StreamingText = ({
  className,
  ended,
  onSettled,
  text,
}: {
  className?: string;
  /** `text` is complete: the reveal runs out, then `onSettled` is called. */
  ended: boolean;
  onSettled: () => void;
  text: string;
}) => {
  const shown = useSmoothText(text, ended);
  const [split] = useState(createStreamSplitter);
  const { finished, tail } = useMemo(() => split(shown), [shown, split]);
  const settled = ended && shown.length === text.length;
  useEffect(() => {
    if (settled) {
      const timer = window.setTimeout(onSettled, SETTLE_MS);
      return () => window.clearTimeout(timer);
    }
  }, [onSettled, settled]);
  const blocks = tail.trim() === "" ? finished : [...finished, tail];
  return (
    <div className={cn("flex flex-col gap-1.5", className)} data-slot="draft">
      {blocks.map((block, index) => (
        <StreamBlock
          caret={!settled && index === finished.length}
          // The words of the block that just ended may still be fading in.
          fading={index >= finished.length - 1}
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks only grow at the end
          key={index}
          text={block}
        />
      ))}
    </div>
  );
};
