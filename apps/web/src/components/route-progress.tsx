import { useRouterState } from "@tanstack/react-router";

/**
 * A thin bar under the top bar while the next page loads. It appears after a
 * short delay and creeps towards the end, so quick navigations show nothing.
 */
export const RouteProgress = () => {
  const loading = useRouterState({ select: (state) => state.isLoading });
  if (!loading) {
    return null;
  }
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden opacity-100 transition-opacity delay-150 duration-150 starting:opacity-0"
    >
      <div className="bg-primary ease-out-quint h-full origin-left scale-x-90 transition-transform delay-150 duration-[6s] motion-reduce:transition-none starting:scale-x-0" />
    </div>
  );
};
