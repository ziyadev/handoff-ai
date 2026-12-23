import { cn } from "cn";
import type { ComponentProps } from "react";
import { useState } from "react";

/**
 * Content that opens and closes in height, both ways and from wherever it is
 * when turned around mid-way (grid rows, no measuring). Content is first
 * rendered when it first opens; something open from the start just shows.
 */
export const Collapse = ({
  children,
  className,
  open,
  ...props
}: ComponentProps<"div"> & { open: boolean }) => {
  const [startedOpen] = useState(open);
  const [rendered, setRendered] = useState(open);
  if (open && !rendered) {
    setRendered(true);
  }
  if (!rendered) {
    return null;
  }
  return (
    <div
      {...props}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-200 ease-out-quint",
        startedOpen ? null : "starting:grid-rows-[0fr] starting:opacity-0",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
      )}
      data-slot="collapse"
      inert={!open}
    >
      <div className={cn("min-h-0 min-w-0 overflow-hidden", className)}>
        {children}
      </div>
    </div>
  );
};
