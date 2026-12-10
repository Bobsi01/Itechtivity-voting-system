"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import styles from "./action-menu.module.css";

export interface ActionMenuItem {
  label: string;
  onSelect: () => void;
  icon?: LucideIcon;
  /** One line under the label, for actions whose effect is not obvious from the name. */
  hint?: string;
  disabled?: boolean;
  tone?: "default" | "danger";
}

export interface ActionMenuGroup {
  heading?: string;
  items: ActionMenuItem[];
}

interface ActionMenuProps {
  /** Accessible name, and the visible trigger text unless iconOnly is set. */
  label: string;
  groups: ActionMenuGroup[];
  iconOnly?: boolean;
  triggerIcon?: LucideIcon;
  align?: "start" | "end";
  /** Extra classes for the trigger, for placement inside toolbars. */
  triggerClassName?: string;
  /** Optional content above the items, such as current status. */
  header?: ReactNode;
}

/**
 * Overflow and grouped-action menu for staff screens. A popover from 640px and a
 * bottom sheet on phones, so secondary actions stay one tap away without crowding
 * the toolbar.
 */
export function ActionMenu({
  label,
  groups,
  iconOnly = false,
  triggerIcon,
  align = "end",
  triggerClassName = "",
  header,
}: ActionMenuProps) {

  const menuId = useId();
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const TriggerIcon = triggerIcon ?? (iconOnly ? MoreHorizontal : ChevronDown);

  function closeMenu(returnFocus: boolean) {

    setIsOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: PointerEvent) {

      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    rootRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();

    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isOpen]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {

    if (!isOpen) return;

    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
      return;
    }

    if (event.key === "Tab") {
      setIsOpen(false);
      return;
    }

    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();

    const items = Array.from(
      rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []
    );
    if (items.length === 0) return;

    const current = items.findIndex((item) => item === document.activeElement);
    let next = 0;
    if (event.key === "ArrowDown") next = (current + 1) % items.length;
    if (event.key === "ArrowUp") next = current <= 0 ? items.length - 1 : current - 1;
    if (event.key === "End") next = items.length - 1;
    items[next]?.focus();
  }

  const visibleGroups = groups.filter((group) => group.items.length > 0);

  return (
    <div ref={rootRef} className={styles.root} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        onClick={() => setIsOpen((open) => !open)}
        className={`${styles.trigger} ${iconOnly ? styles.iconOnly : ""} ${triggerClassName}`}
      >
        {!iconOnly && <span>{label}</span>}
        <TriggerIcon aria-hidden="true" className={!iconOnly && isOpen ? styles.chevronOpen : undefined} />
      </button>

      {isOpen && (
        <>
          <div className={styles.backdrop} aria-hidden="true" onClick={() => closeMenu(true)} />
          <div
            id={menuId}
            role="menu"
            aria-label={label}
            className={`${styles.menu} ${align === "start" ? styles.alignStart : styles.alignEnd}`}
          >
            <div className={styles.handle} aria-hidden="true" />
            {header && <div className={styles.header}>{header}</div>}
            {visibleGroups.map((group, groupIndex) => (
              <div key={group.heading ?? groupIndex} role="group" aria-label={group.heading} className={styles.group}>
                {group.heading && <p className={styles.groupHeading} aria-hidden="true">{group.heading}</p>}
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      onClick={() => {
                        closeMenu(true);
                        item.onSelect();
                      }}
                      className={`${styles.item} ${item.tone === "danger" ? styles.danger : ""}`}
                    >
                      {Icon && <Icon aria-hidden="true" className={styles.itemIcon} />}
                      <span className={styles.itemText}>
                        <span className={styles.itemLabel}>{item.label}</span>
                        {item.hint && <span className={styles.itemHint}>{item.hint}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
