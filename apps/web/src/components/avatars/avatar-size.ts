/** Named avatar edges in px. Call sites may also pass any px value. */
export const AVATAR_SIZES = { xs: 16, sm: 20, md: 28, lg: 36, xl: 48 } as const;
export type AvatarSize = keyof typeof AVATAR_SIZES | number;

export const avatarPx = (size: AvatarSize): number =>
  typeof size === "number" ? size : AVATAR_SIZES[size];
