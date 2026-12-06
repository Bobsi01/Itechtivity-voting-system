"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";

export interface ProjectsNavItem {
  id: string;
  label: string;
  href: string;
}

interface ProjectsMobileNavProps {
  items: readonly ProjectsNavItem[];
  activeId: string;
}

/**
 * Compact mobile header dropdown for switching public exhibition views
 * without wrapping multiple tab links across the header.
 */
export function ProjectsMobileNav({ items, activeId }: ProjectsMobileNavProps) {
  const menuId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeItem = items.find((item) => item.id === activeId) ?? items[0];

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative sm:hidden">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-controls={menuId}
        aria-label="Switch exhibition view"
        onClick={() => setIsOpen((prev) => !prev)}
        className="min-h-11 px-3 py-2 inline-flex items-center gap-2 border border-neutral-900 rounded bg-white text-xs font-semibold text-neutral-900 touch-manipulation select-none active:scale-95 transition-transform"
      >
        <span className="truncate max-w-[140px]">{activeItem?.label}</span>
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={`shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && (
        <div
          id={menuId}
          role="menu"
          aria-label="Exhibition views"
          className="absolute right-0 mt-2 w-56 rounded border border-neutral-900 bg-white shadow-lg py-1 z-50"
        >
          {items.map((item) => {
            const isActive = item.id === activeId;
            return (
              <Link
                key={item.id}
                href={item.href}
                role="menuitem"
                aria-current={isActive ? "page" : undefined}
                onClick={() => setIsOpen(false)}
                className={`min-h-11 px-3.5 py-2 flex items-center justify-between text-xs transition-colors touch-manipulation ${
                  isActive
                    ? "bg-neutral-900 text-white font-semibold"
                    : "text-neutral-800 hover:bg-neutral-100"
                }`}
              >
                <span>{item.label}</span>
                {isActive && <Check size={14} aria-hidden="true" />}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
