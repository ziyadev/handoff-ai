import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useCallback, useId, useState } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Collapse } from "#/components/ui/collapse.tsx";
import { Icon } from "#/components/ui/icon.tsx";

/** "Show …" / "Hide …" and the content it opens, which slides both ways. */
export const Disclosure = ({
  before,
  children,
  className,
  closeLabel,
  openLabel,
}: {
  /** Ahead of the toggle on its row ("Open session"). */
  before?: ReactNode;
  children: ReactNode;
  className?: string;
  closeLabel: string;
  openLabel: string;
}) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  const label = open ? closeLabel : openLabel;
  const toggle = useCallback(() => setOpen((current) => !current), []);
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-1">
        {before}
        <Button
          aria-controls={id}
          aria-expanded={open}
          className={cn("text-fg-2", before ? null : "-ml-2")}
          onClick={toggle}
          size="sm"
          variant="ghost"
        >
          <Icon
            aria-hidden="true"
            className={cn(
              "ease-out-quint transition-transform duration-200",
              open && "rotate-90"
            )}
            icon={ArrowRight01Icon}
          />
          {label}
        </Button>
      </div>
      <Collapse className="pt-1" id={id} open={open}>
        {children}
      </Collapse>
    </div>
  );
};
