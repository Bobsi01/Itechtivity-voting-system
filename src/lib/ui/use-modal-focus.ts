"use client";

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Returns focus to what opened a dialog. A trigger that is busy saving refuses focus, so wait
 * until it is enabled again, and leave focus alone if the user has moved somewhere else.
 */
export function restoreFocus(target: HTMLElement): void {

  if (!target.matches(':disabled')) {
    target.focus();
    return;
  }

  const observer = new MutationObserver(() => {

    if (target.matches(':disabled')) return;
    observer.disconnect();
    const isFocusFree = !document.activeElement || document.activeElement === document.body;
    if (target.isConnected && isFocusFree) target.focus();
  });
  observer.observe(target, { attributes: true, attributeFilter: ['disabled'] });
}

/**
 * Keyboard contract for a modal dialog or drawer: focus moves inside on open,
 * Tab stays inside, Escape closes, and focus returns to whatever opened it.
 * `initialFocus` picks the first element to focus; otherwise the first focusable one.
 */
export function useModalFocus(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  initialFocus?: RefObject<HTMLElement | null>
) {

  // Parents pass inline callbacks; a ref keeps re-renders from re-running the open effect.
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const container = containerRef.current;
    const first = initialFocus?.current ?? container?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();

    function handleKeyDown(event: KeyboardEvent) {

      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab" || !container) return;

      const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.offsetParent !== null
      );
      if (items.length === 0) return;

      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const isInside = container.contains(document.activeElement);

      if (event.shiftKey && (document.activeElement === firstItem || !isInside)) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && (document.activeElement === lastItem || !isInside)) {
        event.preventDefault();
        firstItem.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previous?.isConnected) restoreFocus(previous);
    };
  }, [isOpen, containerRef, initialFocus]);
}
