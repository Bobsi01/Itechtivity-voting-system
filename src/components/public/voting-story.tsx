"use client";

import { useState } from "react";
import { motion } from "motion/react";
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

interface VotingStoryProps {
  headingId: string;
  heading: string;
  showDetail?: boolean;
}

export function VotingStory({ headingId, heading, showDetail = false }: VotingStoryProps) {

  const [activeStep, setActiveStep] = useState(0);
  const cardState = CARD_STATES[activeStep];

  return (
    <div className={styles.story}>
      <h2 id={headingId} className={styles.heading}>{heading}</h2>

      <div className={styles.layout}>
        <div className={styles.cardDock}>
          <div className={styles.cardFrame}>
            <BingoCardArt {...cardState} label={CARD_LABELS[activeStep]} className={styles.art} />
          </div>
          <p className={styles.progress} aria-hidden="true">
            {VOTING_STEPS.map((step, index) => (
              <span key={step.title} data-active={index === activeStep} />
            ))}
          </p>
        </div>

        <ol className={styles.steps}>
          {VOTING_STEPS.map((step, index) => (
            <motion.li
              key={step.title}
              className={styles.step}
              data-active={index === activeStep}
              onViewportEnter={() => setActiveStep(index)}
              viewport={{ amount: 0.65 }}
            >
              <div>
                <span className={styles.number}>{index + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.summary}</p>
                {showDetail && <p className={styles.detail}>{step.detail}</p>}
              </div>
            </motion.li>
          ))}
        </ol>
      </div>

      <ul className={styles.rules}>
        {VOTING_RULES.map((rule) => <li key={rule}>{rule}</li>)}
      </ul>
    </div>
  );
}
