import { cn } from "cn";
import type { ReactNode } from "react";

/** Settings block: h2 with a hairline, a one-line lead, then content. */
export const ConfigSection = ({
  id,
  title,
  description,
  actions,
  className,
  children,
}: {
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  id: string;
  title: string;
}) => (
  <section aria-labelledby={id} className={cn("mt-8 first:mt-0", className)}>
    <div className="flex items-end gap-3 border-b pb-2">
      <h2 className="text-md font-semibold tracking-[-0.01em]" id={id}>
        {title}
      </h2>
      {actions ? <div className="ml-auto flex gap-1.5">{actions}</div> : null}
    </div>
    {description ? (
      <p className="text-fg-2 mt-2 text-sm">{description}</p>
    ) : null}
    <div className="mt-3">{children}</div>
  </section>
);
