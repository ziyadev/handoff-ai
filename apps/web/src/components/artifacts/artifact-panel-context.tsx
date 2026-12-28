import type { Id } from "@handoff/backend/convex/_generated/dataModel";
import type { ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

// Which artifact the side panel shows (components/artifacts/artifact-panel.tsx).
// One panel for the whole app (AppShell): a chip in a chat, a task, Results or
// Apps opens it beside whatever page you're on, and it stays open as you move
// around, like a document you keep beside your work.

export interface OpenArtifact {
  artifactId: Id<"artifacts">;
  /** A specific version; the newest when absent. */
  version?: number;
}

interface ArtifactPanelValue {
  close: () => void;
  open: (artifact: OpenArtifact) => void;
  opened: OpenArtifact | null;
  setVersion: (version: number | undefined) => void;
}

const ArtifactPanelContext = createContext<ArtifactPanelValue | null>(null);

export const ArtifactPanelProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [opened, setOpened] = useState<OpenArtifact | null>(null);
  const open = useCallback((artifact: OpenArtifact) => setOpened(artifact), []);
  const close = useCallback(() => setOpened(null), []);
  const setVersion = useCallback(
    (version: number | undefined) =>
      setOpened((current) =>
        current
          ? {
              artifactId: current.artifactId,
              ...(version === undefined ? {} : { version }),
            }
          : current
      ),
    []
  );
  const value = useMemo(
    () => ({ close, open, opened, setVersion }),
    [close, open, opened, setVersion]
  );
  return (
    <ArtifactPanelContext.Provider value={value}>
      {children}
    </ArtifactPanelContext.Provider>
  );
};

/** The panel's controls; null outside the app shell (a public page, a test). */
export const useArtifactPanel = (): ArtifactPanelValue | null =>
  useContext(ArtifactPanelContext);
