import type {
  ApprovalSource,
  PlainApproval,
  PlainFactIcon,
} from "@handoff/backend/convex/approvalPlain";
import { describeApproval } from "@handoff/backend/convex/approvalPlain";
import {
  Alert02Icon,
  BotIcon,
  Calendar03Icon,
  HandIcon,
  PencilEdit02Icon,
  Plug01Icon,
  UndoIcon,
  UserGroupIcon,
  WorkflowCircle03Icon,
} from "@hugeicons/core-free-icons";
import type { AppIcon } from "#/components/ui/icon.tsx";
import { IS_DESKTOP } from "#/lib/desktop.ts";
import { integrationLabel } from "#/lib/team-types.ts";

// The plain card of an approval (approvalPlain.ts), with this app's
// wording options (desktop folders, connection names) and fact icons.

export type {
  ApprovalSource,
  PlainApproval,
} from "@handoff/backend/convex/approvalPlain";

/** Every plain card, from the stored approval. */
export const plainApproval = (source: ApprovalSource): PlainApproval =>
  describeApproval(source, { desktop: IS_DESKTOP, integrationLabel });

export const FACT_ICONS: Record<PlainFactIcon, AppIcon> = {
  can: PencilEdit02Icon,
  asks: HandIcon,
  runs: BotIcon,
  team: UserGroupIcon,
  tools: Plug01Icon,
  people: UserGroupIcon,
  when: Calendar03Icon,
  warning: Alert02Icon,
  rules: WorkflowCircle03Icon,
  undo: UndoIcon,
};

interface ApprovalDetailLike {
  askFirst?: string;
  canUndo?: boolean;
  detail: string;
  kind: string;
  purpose?: ApprovalSource["purpose"];
  question: string;
  rawChange?: ApprovalSource["change"];
}

/** An inbox row's title: an approval's plain question, else the row's own. */
export const inboxTitle = (item: {
  detail?: ApprovalDetailLike | { kind: string } | null;
  title: string;
}): string => {
  const { detail } = item;
  if (detail?.kind !== "approval" || !("question" in detail)) {
    return item.title;
  }
  return plainApproval({
    question: detail.question,
    detail: detail.detail,
    purpose: detail.purpose,
    change: detail.rawChange,
    ...(detail.canUndo === undefined ? {} : { canUndo: detail.canUndo }),
    ...(detail.askFirst ? { askFirst: detail.askFirst } : {}),
  }).headline;
};
