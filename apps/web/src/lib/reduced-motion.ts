/** Whether the system or the app's appearance setting asks for less motion. */
export const prefersReducedMotion = (): boolean =>
  document.documentElement.dataset.motion === "reduce" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
