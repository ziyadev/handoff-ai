import { api } from "@handoff/backend/convex/_generated/api";
import type { AppTemplate } from "@handoff/backend/convex/appTemplates";
import { APP_TEMPLATES } from "@handoff/backend/convex/appTemplates";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "#/components/harnesses/harness-ui.tsx";
import { todayIso } from "#/lib/artifacts.ts";
import { threadErrorMessage } from "#/lib/threads.ts";
import { AppIconTile } from "./app-icon.tsx";

// "Start from a template" under Apps: ready-made apps (backend
// appTemplates.ts). One click copies one into the person's own apps, with
// a few sample records they can clear, and opens it with "Ask an agent to
// adapt it" offered (artifacts route, ?adapt=true).

const TILE_CLASS =
  "group/tpl bg-card hover:border-border-strong hover:bg-surface-2 focus-visible:ring-ring flex h-full w-full min-w-0 items-start gap-3 rounded-xl border p-3.5 text-left transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-60";

const pagesLine = (template: AppTemplate): string =>
  template.app.pages.map((page) => page.title).join(" · ");

const TemplateTile = ({
  busy,
  disabled,
  onPick,
  template,
}: {
  busy: boolean;
  disabled: boolean;
  onPick: (id: string) => void;
  template: AppTemplate;
}) => {
  const pick = useCallback(() => onPick(template.id), [onPick, template.id]);
  const { app } = template;
  return (
    <li className="flex min-w-0">
      <button
        aria-label={`Use the ${app.name} template`}
        className={TILE_CLASS}
        data-app-template={template.id}
        disabled={disabled}
        onClick={pick}
        type="button"
      >
        <span className="relative">
          <AppIconTile accent={app.accent} icon={app.icon} />
          {busy ? (
            <span className="bg-card/80 absolute inset-0 grid place-items-center rounded-lg">
              <Spinner />
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-base font-semibold">{app.name}</span>
          <span className="text-fg-2 line-clamp-2 text-sm">
            {app.description}
          </span>
          <span className="text-fg-3 mt-1 truncate text-xs">
            {template.forWho} · {pagesLine(template)}
          </span>
        </span>
      </button>
    </li>
  );
};

export const AppTemplateGallery = () => {
  const create = useMutation(api.appGallery.createFromTemplate);
  const navigate = useNavigate();
  const [creating, setCreating] = useState<string | null>(null);
  const onPick = useCallback(
    async (id: string) => {
      setCreating(id);
      try {
        const { artifactId } = await create({
          template: id,
          today: todayIso(),
        });
        await navigate({
          to: "/artifacts/$artifactId",
          params: { artifactId },
          search: { adapt: true },
        });
      } catch (error) {
        toast.error(
          threadErrorMessage(error, "Couldn't make that app. Try again.")
        );
        setCreating(null);
      }
    },
    [create, navigate]
  );
  return (
    <section aria-labelledby="app-templates" className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-md font-semibold" id="app-templates">
          Start from a template
        </h2>
        <p className="text-fg-2 text-sm">
          Ready-made apps for common businesses, with a few sample records to
          clear. Pick one to make it yours, then ask an agent to adapt it.
        </p>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        {APP_TEMPLATES.map((template) => (
          <TemplateTile
            busy={creating === template.id}
            disabled={creating !== null}
            key={template.id}
            onPick={onPick}
            template={template}
          />
        ))}
      </ul>
    </section>
  );
};
