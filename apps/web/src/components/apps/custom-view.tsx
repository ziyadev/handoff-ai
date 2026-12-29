import type { CustomApp } from "@handoff/backend/convex/appModel";
import { textDirection } from "@handoff/backend/convex/appModel";
import { useMemo } from "react";
import type { Of } from "./app-blocks.tsx";
import { useRuntime } from "./app-runtime.tsx";
import type { FrameHeight } from "./custom-app-frame.tsx";
import { CustomAppFrame } from "./custom-app-frame.tsx";

// A custom component (appModel "custom"): the agent's own HTML/CSS/JS on a
// page of a spec app, for what no component can draw. It runs in the same
// sandboxed frame as an older custom app, reaching this app's records,
// sources and named actions through the bridge, with Handoff's tokens and
// base styles injected and the app's current language and direction.

export const CustomViewBlock = ({ c }: { c: Of<"custom"> }) => {
  const runtime = useRuntime();
  const { app } = runtime;
  const frameApp = useMemo<CustomApp>(
    () => ({
      kind: "custom",
      name: app.name,
      description: app.description,
      icon: app.icon,
      accent: app.accent,
      ...(app.collections ? { collections: app.collections } : {}),
      ...(app.sources ? { sources: app.sources } : {}),
      ...(app.actions ? { actions: app.actions } : {}),
      ...(c.html === undefined ? {} : { html: c.html }),
      ...(c.files ? { files: c.files } : {}),
      ...(c.entry ? { entry: c.entry } : {}),
    }),
    [app, c.entry, c.files, c.html]
  );
  const lang = runtime.language ?? undefined;
  return (
    <CustomAppFrame
      app={frameApp}
      dir={lang ? textDirection(lang) : undefined}
      handlers={runtime.handlers}
      height={(c.height ?? "auto") as FrameHeight}
      inputs={runtime.inputs}
      integrations={runtime.integrations}
      lang={lang}
      today={runtime.today}
    />
  );
};
