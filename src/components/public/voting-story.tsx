"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ScanLine, Sticker, Ticket, type LucideIcon } from "lucide-react";
import { BingoCardArt } from "./bingo-card-art";
import { VOTING_RULES, VOTING_STEPS } from "./voting-steps";
import styles from "./voting-story.module.css";

// What the card looks like after each step: activated, stickered, then a stub torn off.
const CARD_STATES = [
  { stickerCount: 0, isActivated: true, tornSlot: null },
  { stickerCount: 26, isActivated: true, tornSlot: null },
  { stickerCount: 26, isActivated: true, tornSlot: 3 },
] as const;

const CARD_LABELS = [
  "The bingo card with its award stubs stamped as activated.",
  "The bingo card with booth stickers collected across the grid.",
  "The bingo card with the slot 3 award stub torn off for a vote.",
];

const STEP_ICONS: readonly LucideIcon[] = [Ticket, Sticker, ScanLine];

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
  const cardState = CARD_STATES[activeStep];

  // The active step is whichever one is nearest the middle of the area left visible by the
  // sticky card. Recomputed from positions on every scroll, so it behaves the same scrolling
  // up or down and never picks a step hidden under the card.
  useEffect(() => {

    let frame = 0;

    function update() {

      frame = 0;
      const dock = dockRef.current?.getBoundingClientRect();
      const isStacked = Boolean(dock && dock.width > window.innerWidth / 2);
      const visibleTop = isStacked && dock ? Math.max(0, dock.bottom) : 0;
      const focusLine = (visibleTop + window.innerHeight) / 2;

      let nearest = 0;
      let nearestDistance = Number.POSITIVE_INFINITY;
      stepRefs.current.forEach((step, index) => {

        if (!step) return;
        const rect = step.getBoundingClientRect();
        const distance = Math.abs((rect.top + rect.bottom) / 2 - focusLine);
        if (distance < nearestDistance) {
          nearest = index;
          nearestDistance = distance;
        }
      });
      setActiveStep(nearest);
    }

    function schedule() {

      if (!frame) frame = requestAnimationFrame(update);
    }

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {

      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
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

        <ol className={styles.steps}>
          {VOTING_STEPS.map((step, index) => {

            const StepIcon = STEP_ICONS[index];

            return (
              <li
                key={step.title}
                ref={(node) => {

                  stepRefs.current[index] = node;
                }}
                id={`${idPrefix}-${index + 1}`}
                className={styles.step}
                data-active={index === activeStep}
              >
                <span className={styles.ghostNumber} aria-hidden="true">{index + 1}</span>
                <div className={styles.stepBody}>
                  <h3>{step.title}</h3>
                  <p>{step.summary}</p>
                  {showDetail && <p className={styles.detail}>{step.detail}</p>}
                  <p className={styles.place}><StepIcon size={18} strokeWidth={1.75} aria-hidden="true" />{step.place}</p>
                </div>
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
