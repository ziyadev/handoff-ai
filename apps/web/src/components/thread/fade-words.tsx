import type { ReactNode } from "react";
import { createContext, useContext } from "react";
import { fadingWords } from "#/lib/streaming-markdown.ts";

const FadingContext = createContext(false);

/** While active, plain text inside fades in word by word as it is added. */
export const FadeWords = ({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) => <FadingContext value={active}>{children}</FadingContext>;

/** Plain text; in a reply being written, its newest words fade in. */
export const FadingText = ({ text }: { text: string }) => {
  const fading = useContext(FadingContext);
  if (!fading) {
    return text;
  }
  const { settled, words } = fadingWords(text);
  return (
    <>
      {settled}
      {words.map((word) => (
        <span className="stream-word" key={word.key}>
          {word.text}
        </span>
      ))}
    </>
  );
};
