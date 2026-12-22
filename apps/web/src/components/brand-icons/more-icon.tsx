import type { BrandIconBaseProps } from "#/components/brand-icons/glyph.tsx";
import { Fallback, Glyph, lookup } from "#/components/brand-icons/glyph.tsx";
import {
  clientGlyphs,
  moreHarnessGlyphs,
  moreIntegrationGlyphs,
  moreProviderGlyphs,
} from "#/components/brand-icons/glyphs-more.tsx";

export type IconSet = "client" | "harness" | "integration" | "provider";

export interface MoreIconProps extends BrandIconBaseProps {
  id: string;
  set: IconSet;
}

const find = (set: IconSet, id: string) => {
  switch (set) {
    case "provider":
      return lookup(moreProviderGlyphs, id);
    case "harness":
      return lookup(moreHarnessGlyphs, id);
    case "integration":
      return lookup(moreIntegrationGlyphs, id);
    default:
      return (
        lookup(clientGlyphs, id) ??
        lookup(moreHarnessGlyphs, id) ??
        lookup(moreIntegrationGlyphs, id)
      );
  }
};

/** A mark from glyphs-more.tsx, else the initial-letter tile. */
export const MoreIcon = ({ set, id, ...rest }: MoreIconProps) => {
  const glyph = find(set, id);
  return glyph ? (
    <Glyph glyph={glyph} {...rest} />
  ) : (
    <Fallback name={id} {...rest} />
  );
};
