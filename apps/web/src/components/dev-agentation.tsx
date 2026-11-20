import { lazy, Suspense, useEffect, useState } from "react";

// Dev-only visual feedback toolbar (https://www.agentation.com). The
// `import.meta.env.DEV` guard is replaced with `false` in production builds, so
// the dynamic import (and the package) is dropped from the client bundle.
const AGENTATION_ENDPOINT = "http://localhost:4747";

const Agentation = import.meta.env.DEV
  ? lazy(() =>
      import("agentation").then((mod) => ({ default: mod.Agentation }))
    )
  : null;

export const DevAgentation = () => {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!(Agentation && mounted)) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <Agentation endpoint={AGENTATION_ENDPOINT} />
    </Suspense>
  );
};
