import type { AppDefinition } from "./appModel";
import { checkApp, formToApp, parseAppJson } from "./appModel";
import type { AppCard, ArtifactContent } from "./artifactModel";
import { ArtifactInputError } from "./artifactModel";

// Between artifact versions and app definitions: a form (the first kind of
// app) and an app's JSON both read as an AppDefinition, and what an agent
// writes is checked (appModel.checkApp) and stored as an app version. Used
// by artifacts.ts, apps.ts and the forms-to-apps migration.

export type AppContent = Extract<ArtifactContent, { kind: "app" }>;

/** The definition a version holds (forms included), or why it can't be read. */
export const appOfContent = (
  content: ArtifactContent,
  title: string
): { app: AppDefinition; ok: true } | { error: string; ok: false } => {
  if (content.kind === "form") {
    return {
      ok: true,
      app: formToApp({
        title,
        fields: content.fields,
        ...(content.note ? { note: content.note } : {}),
        ...(content.submitLabel ? { submitLabel: content.submitLabel } : {}),
      }),
    };
  }
  if (content.kind === "app") {
    return parseAppJson(content.definition);
  }
  return { ok: false, error: `It's a ${content.kind}, not an app.` };
};

export const appCardOf = (app: AppDefinition): AppCard => ({
  kind: app.kind,
  description: app.description,
  icon: app.icon,
  accent: app.accent,
});

/** A definition as stored: checked, then JSON. Throws what's wrong. */
export const storedApp = (
  raw: unknown
): { app: AppDefinition; card: AppCard; content: AppContent } => {
  const checked = checkApp(raw);
  if (!checked.ok) {
    throw new ArtifactInputError(`The app isn't valid: ${checked.error}`);
  }
  return {
    app: checked.app,
    card: appCardOf(checked.app),
    content: { kind: "app", definition: JSON.stringify(checked.app) },
  };
};

/** A form written by an agent becomes an app version; other kinds pass. */
export const asStoredContent = (
  content: ArtifactContent,
  title: string
): { card?: AppCard; content: ArtifactContent } => {
  if (content.kind !== "form" && content.kind !== "app") {
    return { content };
  }
  const read = appOfContent(content, title);
  if (!read.ok) {
    throw new ArtifactInputError(`The app isn't valid: ${read.error}`);
  }
  const stored = storedApp(read.app);
  return { content: stored.content, card: stored.card };
};

/** Whether an artifact kind is an app (forms made before apps included). */
export const isAppKind = (kind: string): boolean =>
  kind === "app" || kind === "form";
