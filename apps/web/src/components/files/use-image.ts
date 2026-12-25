import { useEffect, useState } from "react";

export type LoadedImage =
  | { status: "loading" }
  | { status: "failed" }
  | { height: number; status: "ready"; width: number };

const LOADING: LoadedImage = { status: "loading" };

/**
 * Loads an image off-screen first, so it renders once with its real size
 * (no layout shift) and a missing file shows as missing, not a broken icon.
 */
export const useImage = (src: string | undefined): LoadedImage => {
  const [image, setImage] = useState<LoadedImage>(LOADING);
  useEffect(() => {
    if (!src) {
      setImage({ status: "failed" });
      return;
    }
    setImage(LOADING);
    const probe = new Image();
    probe.onload = () =>
      setImage({
        height: probe.naturalHeight,
        status: "ready",
        width: probe.naturalWidth,
      });
    probe.onerror = () => setImage({ status: "failed" });
    probe.src = src;
    return () => {
      probe.onload = null;
      probe.onerror = null;
    };
  }, [src]);
  return image;
};
