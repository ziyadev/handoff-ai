import { cn } from "cn";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "bg-surface-3 animate-shimmer rounded-(--radius-pill)",
        className
      )}
      data-slot="skeleton"
      {...props}
    />
  );
}

export { Skeleton };
