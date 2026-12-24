"use client";

import { useId, useRef, type ReactNode, type RefObject } from "react";
import { useModalFocus } from "@/lib/ui/use-modal-focus";
import type { LucideIcon } from "lucide-react";

const BUTTON_BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded px-4 text-sm font-semibold whitespace-nowrap transition-colors touch-manipulation select-none active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0";

/**
 * Button styles for staff screens. One spot `primary` per view (ui-ux Rule 2),
 * `secondary` for everything else, `quiet` for low-weight row actions.
 */
export const staffButton = {
  primary: `${BUTTON_BASE} border border-(--spot) bg-(--spot) text-(--ink) hover:bg-(--spot-hover)`,
  ink: `${BUTTON_BASE} border border-neutral-900 bg-neutral-900 text-(--card) hover:bg-neutral-800`,
  secondary: `${BUTTON_BASE} border border-neutral-300 bg-(--card) text-neutral-900 hover:border-neutral-900`,
  quiet: `${BUTTON_BASE} px-3 text-neutral-800 hover:bg-neutral-100`,
  icon: "inline-flex size-11 shrink-0 items-center justify-center rounded border border-neutral-300 bg-(--card) text-neutral-900 transition-colors hover:border-neutral-900 touch-manipulation select-none disabled:opacity-50 [&_svg]:size-4",
} as const;

interface PanelProps {
  title: string;
  icon?: LucideIcon;
  /** Short status or count shown beside the title. */
  meta?: ReactNode;
  /** Toolbar content on the right of the header: a primary button and an ActionMenu at most. */
  actions?: ReactNode;
  children: ReactNode;
  /** Removes body padding for edge-to-edge lists. */
  flush?: boolean;
  className?: string;
}

/** A titled sheet of card stock: the one container staff sections use, so nothing nests. */
export function Panel({ title, icon: Icon, meta, actions, children, flush = false, className = "" }: PanelProps) {

  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className={`rounded-md border border-neutral-300 bg-(--card) ${className}`}>
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-dashed border-neutral-300 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          {Icon && <Icon aria-hidden="true" className="size-4 shrink-0 text-neutral-700" />}
          <h2 id={headingId} className="min-w-0 break-words font-(family-name:--font-display) text-lg font-extrabold leading-tight text-neutral-900">
            {title}
          </h2>
          {meta && <span className="min-w-0 text-sm text-neutral-600">{meta}</span>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  isBusy?: boolean;
  /** Where focus starts; Cancel when left out. */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/** Modal confirmation for event-wide or irreversible actions. Escape and the backdrop cancel. */
export function ConfirmDialog({ isOpen, title, body, confirmLabel, onConfirm, onCancel, isBusy = false, initialFocusRef }: ConfirmDialogProps) {

  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(isOpen, dialogRef, onCancel, initialFocusRef ?? cancelRef);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex h-dvh items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onCancel}>
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md space-y-4 rounded-t-xl border border-neutral-300 bg-(--card) p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-lg sm:p-6"
      >
        <h3 id={titleId} className="font-(family-name:--font-display) text-xl font-extrabold leading-tight text-neutral-900">
          {title}
        </h3>
        <div className="text-sm leading-relaxed text-neutral-700">{body}</div>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button ref={cancelRef} type="button" onClick={onCancel} className={staffButton.secondary}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={isBusy} className={staffButton.ink}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
