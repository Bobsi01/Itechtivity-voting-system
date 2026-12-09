"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Gift, ScanLine, Sticker, Ticket, type LucideIcon } from "lucide-react";
import { BingoCardArt } from "./bingo-card-art";
import { PrizeWheel } from "./prize-wheel";
import { VOTING_RULES, VOTING_STEPS } from "./voting-steps";
import styles from "./voting-story.module.css";

// What the card looks like after each step: activated, stickered, a stub torn off, then full.
const CARD_STATES = [
  { stickerCount: 0, isActivated: true, tornSlot: null },
  { stickerCount: 26, isActivated: true, tornSlot: null },
  { stickerCount: 26, isActivated: true, tornSlot: 3 },
  { stickerCount: 52, isActivated: true, tornSlot: 3 },
] as const;

const PRIZE_STEP = 3;

// After scrolling stops, the page settles on the nearest step if it is this far off.
const SNAP_TOLERANCE_PX = 6;
// Fallback for browsers without the scrollend event: settle this long after the last scroll.
const SCROLL_IDLE_MS = 70;

const CARD_LABELS = [
  "The bingo card with its award stubs stamped as activated.",
  "The bingo card with booth stickers collected across the grid.",
  "The bingo card with the slot 3 award stub torn off for a vote.",
  "A full bingo card with all 52 booth stickers collected.",
];

const STEP_ICONS: readonly LucideIcon[] = [Ticket, Sticker, ScanLine, Gift];

interface VotingStoryProps {
  headingId: string;
  heading: string;
  idPrefix: string;
  showDetail?: boolean;
}

export function VotingStory({ headingId, heading, idPrefix, showDetail = false }: VotingStoryProps) {

  const [activeStep, setActiveStep] = useState(0);
  const dockRef = useRef<HTMLDivElement>(null);
  const stepRefs = useRef<(HTMLLIElement | null)[]>([]);
  const listRef = useRef<HTMLOListElement>(null);
  const cardState = CARD_STATES[activeStep];

  // The active step is whichever one is nearest the middle of the area left visible by the
  // sticky card, recomputed from positions so it behaves the same scrolling up or down. When
  // scrolling stops inside the steps, the page settles on that step: a pull too short to reach
  // the next step eases back to the current one.
  useEffect(() => {

    let frame = 0;
    let idleTimer = 0;
    let isTouching = false;

    function measure() {

      const dock = dockRef.current?.getBoundingClientRect();
      const isStacked = Boolean(dock && dock.width > window.innerWidth / 2);
      const visibleTop = isStacked && dock ? Math.max(0, dock.bottom) : 0;
      const focusLine = (visibleTop + window.innerHeight) / 2;

      let nearest = 0;
      let offset = Number.POSITIVE_INFINITY;
      stepRefs.current.forEach((step, index) => {

        if (!step) return;
        const rect = step.getBoundingClientRect();
        const stepOffset = (rect.top + rect.bottom) / 2 - focusLine;
        if (Math.abs(stepOffset) < Math.abs(offset)) {
          nearest = index;
          offset = stepOffset;
        }
      });

      const list = listRef.current?.getBoundingClientRect();
      const isInside = Boolean(list && list.top < focusLine && list.bottom > focusLine);
      return { nearest, offset, isInside };
    }

    function update() {

      frame = 0;
      setActiveStep(measure().nearest);
    }

    function settle() {

      if (isTouching) return;
      const { offset, isInside } = measure();
      if (!isInside || Math.abs(offset) <= SNAP_TOLERANCE_PX) return;

      const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollBy({ top: offset, behavior: isStill ? "auto" : "smooth" });
    }

    function handleScroll() {

      if (!frame) frame = requestAnimationFrame(update);
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(settle, SCROLL_IDLE_MS);
    }

    // Fires the moment scrolling (including touch momentum) comes to rest, so the settle
    // starts right away instead of after a timeout. A settle that lands on target is a no-op.
    function handleScrollEnd() {

      window.clearTimeout(idleTimer);
      settle();
    }

    function handleTouchStart() {

      isTouching = true;
    }

    function handleTouchEnd() {

      isTouching = false;
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(settle, SCROLL_IDLE_MS);
    }

    update();
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("scrollend", handleScrollEnd);
    window.addEventListener("resize", handleScroll);
    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchend", handleTouchEnd, { passive: true });
    return () => {

      cancelAnimationFrame(frame);
      window.clearTimeout(idleTimer);
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("scrollend", handleScrollEnd);
      window.removeEventListener("resize", handleScroll);
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchend", handleTouchEnd);
    };
  }, []);

  return (
    <div className={styles.story}>
      <h2 id={headingId} className={styles.heading}>{heading}</h2>

      <div className={styles.layout}>
        <div ref={dockRef} className={styles.cardDock}>
          <div className={styles.cardFrame}>
            <BingoCardArt {...cardState} label={CARD_LABELS[activeStep]} className={styles.art} />
          </div>

          <div className={styles.rail}>
            <nav aria-label="Voting steps">
              <ol>
                {VOTING_STEPS.map((step, index) => (
                  <li key={step.title}>
                    <a
                      href={`#${idPrefix}-${index + 1}`}
                      aria-current={index === activeStep ? "step" : undefined}
                      data-done={index < activeStep}
                    >
                      <span className={styles.railNumber}>{index + 1}</span>
                      <span>{step.title}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
            <p className={styles.status} aria-hidden="true">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={activeStep}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                >
                  {VOTING_STEPS[activeStep].cardStatus}
                </motion.span>
              </AnimatePresence>
            </p>
          </div>
        </div>

        <ol ref={listRef} className={styles.steps}>
          {VOTING_STEPS.map((step, index) => {

            const StepIcon = STEP_ICONS[index];

            return (
              <li
                key={step.title}
                ref={(node) => {

                  stepRefs.current[index] = node;
                }}
                id={`${idPrefix}-${index + 1}`}
                className={`${styles.step} ${index === PRIZE_STEP ? styles.prizeStep : ""}`}
                data-active={index === activeStep}
              >
                {index !== PRIZE_STEP && <span className={styles.ghostNumber} aria-hidden="true">{index + 1}</span>}
                <div className={styles.stepBody}>
                  <h3>{step.title}</h3>
                  <p>{step.summary}</p>
                  {showDetail && <p className={styles.detail}>{step.detail}</p>}
                  <p className={styles.place}><StepIcon size={18} strokeWidth={1.75} aria-hidden="true" />{step.place}</p>
                </div>
                {index === PRIZE_STEP && <div className={styles.prize}><PrizeWheel /></div>}
              </li>
            );
          })}
        </ol>
      </div>

      <ul className={styles.rules}>
        {VOTING_RULES.map((rule) => <li key={rule}>{rule}</li>)}
      </ul>
    </div>
  );
}
