"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { EllipsisVertical, House, LayoutGrid, ScanLine, type LucideIcon } from "lucide-react";
import styles from "./public-menu.module.css";

const MENU_ITEMS: readonly { href: string; label: string; hint: string; icon: LucideIcon }[] = [
  { href: "/", label: "Event home", hint: "About Itechtivity 2027", icon: House },
  { href: "/projects", label: "Capstone projects", hint: "Directory, map and awards", icon: LayoutGrid },
  { href: "/validate", label: "Check your card", hint: "See which stubs are still unused", icon: ScanLine },
];

interface PublicMenuProps {
  /** The page the menu sits on, left out of the list. */
  currentHref: string;
}

/** Overflow menu for the public pages: a three-dot button that opens a small sheet of links. */
export function PublicMenu({ currentHref }: PublicMenuProps) {

  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const items = MENU_ITEMS.filter((item) => item.href !== currentHref);

  useEffect(() => {

    if (!isOpen) return;
    menuRef.current?.querySelector<HTMLElement>("a")?.focus();

    function handleKey(event: globalThis.KeyboardEvent) {

      if (event.key === "Escape") {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    }

    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [isOpen]);

  return (
    <div className={styles.wrap}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.trigger}
        aria-label="More pages"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        onClick={() => setIsOpen((value) => !value)}
      >
        <EllipsisVertical size={22} aria-hidden="true" />
      </button>

      <AnimatePresence>
        {isOpen && (
          <>
            <motion.div
              className={styles.backdrop}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setIsOpen(false)}
              aria-hidden="true"
            />
            <motion.div
              ref={menuRef}
              id={menuId}
              className={styles.menu}
              initial={{ opacity: 0, scale: 0.92, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -4 }}
              transition={{ type: "spring", stiffness: 480, damping: 34 }}
            >
              <nav aria-label="More pages">
                <ul>
                  {items.map(({ href, label, hint, icon: Icon }) => (
                    <li key={href}>
                      <Link href={href} onClick={() => setIsOpen(false)}>
                        <span className={styles.icon} aria-hidden="true"><Icon size={20} strokeWidth={1.75} /></span>
                        <span className={styles.text}>
                          <span>{label}</span>
                          <span className={styles.hint}>{hint}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
