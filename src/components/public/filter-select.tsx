"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";
import styles from "./filter-select.module.css";

export interface FilterOption {
  value: string;
  label: string;
}

interface FilterSelectProps {
  label: string;
  value: string;
  options: readonly FilterOption[];
  onChange: (value: string) => void;
}

/**
 * Single-choice listbox for the directory filters. Opens as a bottom sheet on
 * phones (thumb reach, long category names) and as a popover from 640px up.
 */
export function FilterSelect({ label, value, options, onChange }: FilterSelectProps) {

  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;
  const labelId = `${baseId}-label`;
  const selected = options.find((option) => option.value === value) ?? options[0];

  useEffect(() => {

    if (!isOpen) return;
    listRef.current?.focus();
    listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [isOpen, activeIndex]);

  function open() {

    setActiveIndex(Math.max(0, options.findIndex((option) => option.value === value)));
    setIsOpen(true);
  }

  function close() {

    setIsOpen(false);
    triggerRef.current?.focus();
  }

  function choose(index: number) {

    onChange(options[index].value);
    close();
  }

  function handleListKey(event: KeyboardEvent<HTMLUListElement>) {

    const last = options.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: Math.min(activeIndex + 1, last),
      ArrowUp: Math.max(activeIndex - 1, 0),
      Home: 0,
      End: last,
    };

    if (event.key in moves) {
      event.preventDefault();
      setActiveIndex(moves[event.key]);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close();
    }
  }

  return (
    <div className={styles.field}>
      <span id={labelId} className={styles.label}>{label}</span>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-labelledby={`${labelId} ${baseId}-value`}
        data-filtered={value !== options[0]?.value}
        onClick={() => (isOpen ? close() : open())}
        onKeyDown={(event) => {

          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            open();
          }
        }}
      >
        <span id={`${baseId}-value`} className={styles.value}>{selected?.label}</span>
        <ChevronDown size={18} aria-hidden="true" className={styles.chevron} />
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
              onClick={close}
              aria-hidden="true"
            />
            <motion.div
              className={styles.panel}
              onMouseDown={(event) => event.preventDefault()}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              transition={{ type: "spring", stiffness: 420, damping: 36 }}
            >
              <span className={styles.handle} aria-hidden="true" />
              <p className={styles.panelTitle} aria-hidden="true">{label}</p>
              <ul
                ref={listRef}
                id={listId}
                role="listbox"
                tabIndex={-1}
                aria-labelledby={labelId}
                aria-activedescendant={`${baseId}-option-${activeIndex}`}
                className={styles.list}
                onKeyDown={handleListKey}
                onBlur={(event) => {

                  if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) setIsOpen(false);
                }}
              >
                {options.map((option, index) => (
                  <li
                    key={option.value}
                    id={`${baseId}-option-${index}`}
                    role="option"
                    data-index={index}
                    aria-selected={option.value === value}
                    data-active={index === activeIndex}
                    className={styles.option}
                    onPointerEnter={() => setActiveIndex(index)}
                    onClick={() => choose(index)}
                  >
                    <span>{option.label}</span>
                    {option.value === value && <Check size={18} aria-hidden="true" />}
                  </li>
                ))}
              </ul>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
