import { cn } from "cn";
import type { ReactNode } from "react";
import { CopyButton } from "#/components/harnesses/connect-steps.tsx";

interface CodeBlockProps {
  className?: string;
  /** Accessible name of the copy button, e.g. "Copy command". */
  copyLabel: string;
  /** Header text: a file path ("~/.cursor/mcp.json") or "Terminal". */
  label: ReactNode;
  text: string;
}

/**
 * A mono well with a header (what it is, Copy) over the text. Long lines
 * wrap instead of scrolling, so nothing is cut off on a phone.
 */
export const CodeBlock = ({
  label,
  text,
  copyLabel,
  className,
}: CodeBlockProps) => (
  <div className={cn("overflow-hidden rounded-lg border", className)}>
    <div className="bg-surface-2 flex min-h-9 items-center gap-2 border-b py-1 pr-1 pl-3">
      <span className="text-fg-2 min-w-0 flex-1 truncate font-mono text-xs">
        {label}
      </span>
      <CopyButton label={copyLabel} text={text} />
    </div>
    <pre className="bg-background text-foreground px-3 py-2.5 font-mono text-xs leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap">
      <code>{text}</code>
    </pre>
  </div>
);
