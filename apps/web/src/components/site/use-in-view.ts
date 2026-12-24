import type { RefObject } from "react";
import { useEffect, useState } from "react";

/** Whether the element is on screen; `margin` shrinks or grows the screen. */
export const useInView = (
  ref: RefObject<Element | null>,
  margin = "0px"
): boolean => {
  const [isInView, setIsInView] = useState(false);
  useEffect(() => {
    if (!ref.current) {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setIsInView(entry?.isIntersecting ?? false),
      { rootMargin: margin }
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [margin, ref]);
  return isInView;
};
