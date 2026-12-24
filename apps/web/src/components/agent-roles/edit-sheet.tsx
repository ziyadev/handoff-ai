import { Cancel01Icon } from "@hugeicons/core-free-icons";
import type { FormEvent, ReactNode } from "react";
import { useCallback } from "react";
import { Button } from "#/components/ui/button.tsx";
import { Icon } from "#/components/ui/icon.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "#/components/ui/sheet.tsx";

interface EditSheetProps {
  children: ReactNode;
  /** First breadcrumb, which also closes the sheet ("Agent roles"). */
  crumb: string;
  /** Short, screen-reader description of the sheet. */
  description: string;
  /** Left side of the footer (e.g. an Archive button). */
  footerStart?: ReactNode;
  /** Id of the `<SheetForm>` inside `children`; the footer submits it. */
  formId: string;
  /** Icon shown before the title crumb. */
  icon?: ReactNode;
  onClose: () => void;
  open: boolean;
  /** View only: the footer has a single Close button. */
  readOnly?: boolean;
  submitLabel: string;
  /** Disables the submit button while a save is in flight. */
  submitting?: boolean;
  title: string;
}

/**
 * Right-side edit drawer (DESIGN.md 5.16): 52px breadcrumb bar, scrolling
 * body and a footer with Cancel / Save. Full-screen below 640px.
 */
export const EditSheet = ({
  open,
  onClose,
  formId,
  crumb,
  icon,
  title,
  description,
  submitLabel,
  children,
  footerStart,
  readOnly = false,
  submitting = false,
}: EditSheetProps) => {
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onClose();
      }
    },
    [onClose]
  );

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="ease-drawer shadow-pop w-full gap-0 p-0 outline-none data-[state=closed]:duration-200 data-[state=open]:duration-[340ms] max-sm:border-l-0 sm:w-[min(620px,100vw)] sm:max-w-none"
        overlayClassName="bg-transparent"
        showCloseButton={false}
      >
        <div className="flex h-(--topbar-h) shrink-0 items-center gap-1 border-b pr-2.5 pl-4">
          <nav
            aria-label="Breadcrumb"
            className="text-fg-2 flex min-w-0 flex-1 items-center gap-1.5 text-sm"
          >
            <SheetClose className="hover:text-foreground shrink-0 rounded-sm outline-none focus-visible:shadow-[0_0_0_2px_var(--ring)]">
              {crumb}
            </SheetClose>
            <span aria-hidden="true" className="text-fg-4">
              /
            </span>
            {icon}
            <SheetTitle className="text-foreground truncate text-sm font-medium">
              {title}
            </SheetTitle>
          </nav>
          <SheetDescription className="sr-only">{description}</SheetDescription>
          <SheetClose asChild>
            <Button aria-label="Close" size="icon-sm" variant="ghost">
              <Icon icon={Cancel01Icon} />
            </Button>
          </SheetClose>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8 max-sm:px-4">
          {children}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3">
          {footerStart ? <div className="mr-auto">{footerStart}</div> : null}
          <SheetClose asChild>
            <Button variant="secondary">{readOnly ? "Close" : "Cancel"}</Button>
          </SheetClose>
          {readOnly ? null : (
            <Button disabled={submitting} form={formId} type="submit">
              {submitLabel}
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
};

/** The form inside an `EditSheet`; submitting it never reloads the page. */
export const SheetForm = ({
  id,
  onSubmit,
  children,
  disabled = false,
}: {
  children: ReactNode;
  /** Read-only: disables every control inside. */
  disabled?: boolean;
  id: string;
  onSubmit: () => void;
}) => {
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      onSubmit();
    },
    [onSubmit]
  );
  return (
    <form className="flex flex-col" id={id} onSubmit={submit}>
      <fieldset
        className="flex min-w-0 flex-col border-0 p-0"
        disabled={disabled}
      >
        {children}
      </fieldset>
    </form>
  );
};

/** Labelled form field: label, control, optional hint (DESIGN.md 5.2). */
export const FormField = ({
  label,
  htmlFor,
  hint,
  children,
}: {
  children: ReactNode;
  hint?: ReactNode;
  htmlFor: string;
  label: string;
}) => (
  <div className="flex flex-col gap-1.5">
    <label className="text-sm font-medium" htmlFor={htmlFor}>
      {label}
    </label>
    {children}
    {hint ? <p className="text-fg-3 text-xs">{hint}</p> : null}
  </div>
);

/** Toggle row inside a bordered list: title + description + control. */
export const ToggleRow = ({
  id,
  title,
  description,
  icon,
  control,
}: {
  control: ReactNode;
  description: string;
  icon?: ReactNode;
  id: string;
  title: string;
}) => (
  <li className="border-divider flex items-center gap-3 border-t px-3.5 py-2.5 first:border-t-0">
    {icon}
    <div className="min-w-0 flex-1">
      <label className="text-sm font-medium" htmlFor={id}>
        {title}
      </label>
      <p className="text-fg-2 text-xs">{description}</p>
    </div>
    {control}
  </li>
);
