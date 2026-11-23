import { BotIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import type { ReactNode } from "react";
import type { BrandGlyph } from "#/components/brand-icons/glyphs.tsx";
import {
  clientGlyphs,
  harnessGlyphs,
  integrationGlyphs,
  providerGlyphs,
} from "#/components/brand-icons/glyphs.tsx";
import { Icon } from "#/components/ui/icon.tsx";

export type ProviderId = keyof typeof providerGlyphs;
export type HarnessId = keyof typeof harnessGlyphs | "custom";
export type IntegrationId = keyof typeof integrationGlyphs;
/** An MCP client's logo: its own mark, else a harness or integration one. */
export type ClientIconId =
  | keyof typeof clientGlyphs
  | keyof typeof harnessGlyphs
  | keyof typeof integrationGlyphs;

const DEFAULT_SIZE = 16;
const FALLBACK_FONT_RATIO = 0.55;

interface BrandIconBaseProps {
  className?: string;
  /** Accessible name. Omit when the icon is decorative (it is then aria-hidden). */
  label?: string;
  size?: number;
}

const a11y = (label?: string) =>
  label
    ? ({ role: "img", "aria-label": label } as const)
    : ({ "aria-hidden": true } as const);

interface GlyphProps extends BrandIconBaseProps {
  glyph: BrandGlyph;
}

const Glyph = ({
  glyph,
  size = DEFAULT_SIZE,
  className,
  label,
}: GlyphProps) => (
  // biome-ignore lint/a11y/noSvgWithoutTitle: aria-label or aria-hidden is set through a11y(label)
  <svg
    {...a11y(label)}
    className={cn("shrink-0", className)}
    fill={glyph.mono ? "currentColor" : "none"}
    height={size}
    viewBox={glyph.viewBox}
    width={size}
    xmlns="http://www.w3.org/2000/svg"
  >
    {label ? <title>{label}</title> : null}
    {glyph.paths}
  </svg>
);

interface FallbackProps extends BrandIconBaseProps {
  children?: ReactNode;
  name: string;
}

/** Initial-letter tile for ids without a vendored logo. */
const Fallback = ({
  name,
  size = DEFAULT_SIZE,
  className,
  label,
  children,
}: FallbackProps) => (
  <span
    {...a11y(label)}
    className={cn(
      "bg-muted text-fg-3 grid shrink-0 place-items-center rounded-sm font-semibold",
      className
    )}
    style={{
      width: size,
      height: size,
      fontSize: Math.round(size * FALLBACK_FONT_RATIO),
    }}
  >
    {children ?? name[0]?.toUpperCase()}
  </span>
);

const lookup = (
  glyphs: Record<string, BrandGlyph>,
  id: string
): BrandGlyph | undefined =>
  Object.hasOwn(glyphs, id) ? glyphs[id] : undefined;

interface ProviderIconProps extends BrandIconBaseProps {
  /** models.dev provider id, e.g. "anthropic", "openai", "google". */
  provider: ProviderId | (string & {});
}

export const ProviderIcon = ({ provider, ...rest }: ProviderIconProps) => {
  const glyph = lookup(providerGlyphs, provider);
  return glyph ? (
    <Glyph glyph={glyph} {...rest} />
  ) : (
    <Fallback name={provider} {...rest} />
  );
};

interface HarnessIconProps extends BrandIconBaseProps {
  /** e.g. "claude-code", "codex", "cursor", "gemini-cli", "devin", "custom". */
  harness: HarnessId | (string & {});
}

export const HarnessIcon = ({ harness, ...rest }: HarnessIconProps) => {
  const glyph = lookup(harnessGlyphs, harness);
  if (glyph) {
    return <Glyph glyph={glyph} {...rest} />;
  }
  if (harness === "custom") {
    const size = rest.size ?? DEFAULT_SIZE;
    return (
      <Fallback name={harness} {...rest}>
        <Icon
          icon={BotIcon}
          style={{ width: size * 0.7, height: size * 0.7 }}
        />
      </Fallback>
    );
  }
  return <Fallback name={harness} {...rest} />;
};

interface IntegrationIconProps extends BrandIconBaseProps {
  /** e.g. "github", "gitlab", "linear", "slack", "vercel", "sentry". */
  name: IntegrationId | (string & {});
}

export const IntegrationIcon = ({ name, ...rest }: IntegrationIconProps) => {
  const glyph = lookup(integrationGlyphs, name);
  return glyph ? (
    <Glyph glyph={glyph} {...rest} />
  ) : (
    <Fallback name={name} {...rest} />
  );
};

interface ClientIconProps extends BrandIconBaseProps {
  /** e.g. "claude", "vscode", "cursor", "codex", "mcp". */
  client: ClientIconId;
}

export const ClientIcon = ({ client, ...rest }: ClientIconProps) => {
  const glyph =
    lookup(clientGlyphs, client) ??
    lookup(harnessGlyphs, client) ??
    lookup(integrationGlyphs, client);
  return glyph ? (
    <Glyph glyph={glyph} {...rest} />
  ) : (
    <Fallback name={client} {...rest} />
  );
};
