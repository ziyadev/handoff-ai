import { BotIcon } from "@hugeicons/core-free-icons";
import { cn } from "cn";
import { lazy, Suspense } from "react";
import type { BrandIconBaseProps } from "#/components/brand-icons/glyph.tsx";
import {
  DEFAULT_SIZE,
  Fallback,
  Glyph,
  lookup,
} from "#/components/brand-icons/glyph.tsx";
import {
  harnessGlyphs,
  integrationGlyphs,
  providerGlyphs,
} from "#/components/brand-icons/glyphs.tsx";
import type {
  clientGlyphs,
  moreHarnessGlyphs,
  moreIntegrationGlyphs,
  moreProviderGlyphs,
} from "#/components/brand-icons/glyphs-more.tsx";
import type { MoreIconProps } from "#/components/brand-icons/more-icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";

type HarnessGlyphId =
  | keyof typeof harnessGlyphs
  | keyof typeof moreHarnessGlyphs;

export type ProviderId =
  | keyof typeof providerGlyphs
  | keyof typeof moreProviderGlyphs;
export type HarnessId = HarnessGlyphId | "custom";
export type IntegrationId =
  | keyof typeof integrationGlyphs
  | keyof typeof moreIntegrationGlyphs;
/** An MCP client's logo: its own mark, else a harness or integration one. */
export type ClientIconId =
  | keyof typeof clientGlyphs
  | HarnessGlyphId
  | IntegrationId;

const MoreIcon = lazy(() =>
  import("#/components/brand-icons/more-icon.tsx").then((module) => ({
    default: module.MoreIcon,
  }))
);

/**
 * A mark outside the bundled set. The server renders it in place; on the
 * client an empty box of the same size holds its spot until it loads.
 */
const LazyIcon = (props: MoreIconProps) => {
  const size = props.size ?? DEFAULT_SIZE;
  return (
    <Suspense
      fallback={
        <span
          aria-hidden
          className={cn("inline-block shrink-0", props.className)}
          style={{ width: size, height: size }}
        />
      }
    >
      <MoreIcon {...props} />
    </Suspense>
  );
};

interface ProviderIconProps extends BrandIconBaseProps {
  /** models.dev provider id, e.g. "anthropic", "openai", "google". */
  provider: ProviderId | (string & {});
}

export const ProviderIcon = ({ provider, ...rest }: ProviderIconProps) => {
  const glyph = lookup(providerGlyphs, provider);
  return glyph ? (
    <Glyph glyph={glyph} {...rest} />
  ) : (
    <LazyIcon id={provider} set="provider" {...rest} />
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
  return <LazyIcon id={harness} set="harness" {...rest} />;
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
    <LazyIcon id={name} set="integration" {...rest} />
  );
};

interface ClientIconProps extends BrandIconBaseProps {
  /** e.g. "claude", "vscode", "cursor", "codex", "mcp". */
  client: ClientIconId;
}

export const ClientIcon = ({ client, ...rest }: ClientIconProps) => {
  const glyph =
    lookup(harnessGlyphs, client) ?? lookup(integrationGlyphs, client);
  return glyph ? (
    <Glyph glyph={glyph} {...rest} />
  ) : (
    <LazyIcon id={client} set="client" {...rest} />
  );
};
