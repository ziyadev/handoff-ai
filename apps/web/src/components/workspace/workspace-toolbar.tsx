import type { ReactNode } from "react";
import { createContext, useContext } from "react";
import { createPortal } from "react-dom";

// The tabs row has a right-hand slot for the active tab's tools (Unified /
// Split, "Viewed 1/4", review actions…). Tabs render <WorkspaceToolbar> anywhere
// in their tree and it portals into that slot, so each tab owns its tools.

export const WorkspaceToolbarContext = createContext<HTMLElement | null>(null);

/** Renders `children` in the tabs row, right-aligned, while the tab is mounted. */
export const WorkspaceToolbar = ({ children }: { children: ReactNode }) => {
  const slot = useContext(WorkspaceToolbarContext);
  return slot ? createPortal(children, slot) : null;
};
