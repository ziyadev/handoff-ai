import { WORKSPACE_NAME_MAX } from "@handoff/backend/convex/permissions";
import { createFileRoute } from "@tanstack/react-router";
import type { ChangeEvent } from "react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { SubmitButton } from "#/components/auth/auth-controls.tsx";
import { PageData } from "#/components/page-data.tsx";
import { ConfirmAction } from "#/components/settings/confirm-action.tsx";
import { webOnlySettingsPage } from "#/components/settings/settings-nav.tsx";
import {
  SettingsForm,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from "#/components/settings/settings-page.tsx";
import {
  SlugField,
  useSlugStatus,
} from "#/components/settings/workspace/slug-field.tsx";
import { WorkspaceIconField } from "#/components/settings/workspace/workspace-icon-field.tsx";
import { Field, FieldLabel } from "#/components/ui/field.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "#/lib/auth-errors.ts";
import { prefetch } from "#/lib/route-data.ts";
import { seo } from "#/lib/seo.ts";
import type { ActiveWorkspace } from "#/lib/workspace.ts";
import { activeWorkspaceQuery, useActiveWorkspace } from "#/lib/workspace.ts";

const PAGE_QUERIES = [activeWorkspaceQuery];

export const Route = createFileRoute("/_app/settings/workspace")({
  beforeLoad: () => webOnlySettingsPage(),
  head: () => ({ meta: seo({ title: "Workspace settings" }) }),
  loader: ({ context }) => prefetch(context.queryClient, ...PAGE_QUERIES),
  component: WorkspaceGeneralPageRoute,
});

const DetailsForm = ({
  workspace,
  canEdit,
}: {
  canEdit: boolean;
  workspace: ActiveWorkspace;
}) => {
  const [name, setName] = useState(workspace.name);
  const [slug, setSlug] = useState(workspace.slug);
  const [pending, setPending] = useState(false);
  const slugStatus = useSlugStatus(slug, workspace.slug);

  const changeName = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setName(event.target.value),
    []
  );

  const trimmed = name.trim();
  const nameChanged = trimmed !== workspace.name;
  const slugChanged = slug !== workspace.slug;
  const slugOk = slugStatus === "unchanged" || slugStatus === "available";
  const canSave =
    canEdit && trimmed.length > 0 && (nameChanged || slugChanged) && slugOk;

  const save = useCallback(async () => {
    if (!canSave) {
      return;
    }
    setPending(true);
    const { error } = await authClient.organization.update({
      organizationId: workspace.id,
      data: {
        ...(nameChanged ? { name: trimmed } : {}),
        ...(slugChanged ? { slug } : {}),
      },
    });
    setPending(false);
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    toast.success("Workspace updated");
  }, [canSave, nameChanged, slugChanged, trimmed, slug, workspace.id]);

  return (
    <SettingsForm onSubmit={save}>
      <Field>
        <FieldLabel htmlFor="ws-name">Workspace name</FieldLabel>
        <Input
          disabled={!canEdit}
          id="ws-name"
          maxLength={WORKSPACE_NAME_MAX}
          onChange={changeName}
          value={name}
        />
      </Field>
      <Field>
        <SlugField
          disabled={!canEdit}
          id="ws-url"
          onChange={setSlug}
          status={slugStatus}
          value={slug}
        />
      </Field>
      {canEdit ? (
        <div>
          <SubmitButton
            className="w-auto"
            disabled={!canSave}
            pending={pending}
            size="default"
          >
            Save changes
          </SubmitButton>
        </div>
      ) : null}
    </SettingsForm>
  );
};

const DangerZone = ({ workspace }: { workspace: ActiveWorkspace }) => {
  const canDelete =
    workspace.permissions.organization?.includes("delete") ?? false;

  const leave = useCallback(async () => {
    const { error } = await authClient.organization.leave({
      organizationId: workspace.id,
    });
    if (error) {
      toast.error(authErrorMessage(error));
      return false;
    }
    toast.success(`You left ${workspace.name}`);
    return true;
  }, [workspace.id, workspace.name]);

  const remove = useCallback(async () => {
    const { error } = await authClient.organization.delete({
      organizationId: workspace.id,
    });
    if (error) {
      toast.error(authErrorMessage(error));
      return false;
    }
    toast.success(`Deleted ${workspace.name}`);
    return true;
  }, [workspace.id, workspace.name]);

  if (workspace.personal) {
    return (
      <SettingsSection title="Danger zone" tone="danger">
        <SettingsNote className="mt-3">
          This is your personal workspace. It can't be deleted or left; it goes
          away with your account.
        </SettingsNote>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title="Danger zone" tone="danger">
      <SettingsRow
        description="You'll lose access until someone invites you again. The last owner can't leave."
        title="Leave workspace"
      >
        <ConfirmAction
          confirmLabel="Leave workspace"
          description={`You'll lose access to ${workspace.name} and its threads.`}
          onConfirm={leave}
          title={`Leave ${workspace.name}?`}
          triggerLabel="Leave workspace"
        />
      </SettingsRow>
      {canDelete ? (
        <SettingsRow
          className="border-b-0"
          description="Permanently delete this workspace for every member. This cannot be undone."
          title="Delete workspace"
        >
          <ConfirmAction
            confirmLabel="Delete workspace"
            description="Every member loses access, and its members, invitations and roles are removed. This cannot be undone."
            onConfirm={remove}
            title={`Delete ${workspace.name}?`}
            triggerLabel="Delete workspace"
          />
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
};

function WorkspaceGeneralPageRoute() {
  return (
    <PageData queries={PAGE_QUERIES}>
      <WorkspaceGeneralPage />
    </PageData>
  );
}

function WorkspaceGeneralPage() {
  const { workspace } = useActiveWorkspace();
  if (!workspace) {
    return (
      <SettingsPage
        description="Your workspace name, address, and identity."
        title="General"
      >
        <Skeleton className="h-40 w-full" />
      </SettingsPage>
    );
  }
  const canEdit = workspace.capabilities.includes("workspace:update");

  return (
    <SettingsPage
      description="Your workspace name, address, and identity."
      title="General"
    >
      <SettingsSection title="Workspace">
        <WorkspaceIconField
          canEdit={canEdit}
          logo={workspace.logo}
          name={workspace.name}
        />
        {/* key: reset the form when the workspace (or its saved values) changes. */}
        <DetailsForm
          canEdit={canEdit}
          key={`${workspace.id}:${workspace.name}:${workspace.slug}`}
          workspace={workspace}
        />
        {canEdit ? null : (
          <SettingsNote className="mt-4">
            Your role ({workspace.roleLabel}) can view these settings but not
            change them.
          </SettingsNote>
        )}
      </SettingsSection>

      <DangerZone workspace={workspace} />
    </SettingsPage>
  );
}
