import type { ArtifactKind } from "@handoff/backend/convex/artifactModel";
import {
  CheckListIcon,
  DashboardSquare01Icon,
  File01Icon,
  Globe02Icon,
  Image01Icon,
  Note01Icon,
  PencilEdit02Icon,
  Table01Icon,
} from "@hugeicons/core-free-icons";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { Icon } from "#/components/ui/icon.tsx";

export const KIND_ICONS: Record<ArtifactKind, AppIcon> = {
  document: Note01Icon,
  table: Table01Icon,
  images: Image01Icon,
  page: Globe02Icon,
  file: File01Icon,
  form: PencilEdit02Icon,
  checklist: CheckListIcon,
  app: DashboardSquare01Icon,
};

export const ArtifactKindIcon = ({
  className,
  kind,
}: {
  className?: string;
  kind: ArtifactKind;
}) => <Icon aria-hidden="true" className={className} icon={KIND_ICONS[kind]} />;
