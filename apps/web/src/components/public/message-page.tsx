import type { MarkId } from "@handoff/backend/convex/marks/stored";
import type { ReactNode } from "react";
import type { MarkState } from "#/components/avatars/agent-mark.tsx";
import { PublicShell } from "#/components/public/public-shell.tsx";
import { PageIntro } from "#/components/site/band.tsx";
import { Character } from "#/components/site/character.tsx";

interface MessagePageProps {
  character: MarkId;
  children: ReactNode;
  lead: string;
  /** Logo-only chrome (outside the Convex provider). */
  minimal?: boolean;
  state: MarkState;
  title: string;
}

/** A page with one thing to say: not found, or something broke. */
export const MessagePage = ({
  character,
  children,
  lead,
  minimal,
  state,
  title,
}: MessagePageProps) => (
  <PublicShell minimal={minimal}>
    <div className="site-band site-orange grid min-h-[calc(100dvh-3.5rem)] content-center">
      <PageIntro
        figure={<Character id={character} state={state} />}
        lead={lead}
        title={title}
        tone="orange"
      >
        {children}
      </PageIntro>
    </div>
  </PublicShell>
);
