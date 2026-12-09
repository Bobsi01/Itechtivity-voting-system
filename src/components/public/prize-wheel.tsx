"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import styles from "./prize-wheel.module.css";

const WEDGE_COUNT = 8;
const RADIUS = 96;
const CENTER = 100;

// Wedge fills cycle through the event inks so the wheel reads as printed, not as a casino prop.
const WEDGE_FILLS = ["var(--spot)", "var(--field)", "var(--card)", "var(--field-deep)"];
const WEDGE_MARKS = ["var(--ink)", "var(--spot)", "var(--field)", "var(--spot)"];

function wedgePath(index: number): string {

  const step = (Math.PI * 2) / WEDGE_COUNT;
  const start = index * step - Math.PI / 2;
  const end = start + step;
  const x1 = CENTER + RADIUS * Math.cos(start);
  const y1 = CENTER + RADIUS * Math.sin(start);
  const x2 = CENTER + RADIUS * Math.cos(end);
  const y2 = CENTER + RADIUS * Math.sin(end);
  return `M${CENTER} ${CENTER}L${x1.toFixed(2)} ${y1.toFixed(2)}A${RADIUS} ${RADIUS} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}Z`;
}

function starPoint(index: number): { x: number; y: number } {

  const angle = (index + 0.5) * ((Math.PI * 2) / WEDGE_COUNT) - Math.PI / 2;
  return { x: CENTER + RADIUS * 0.66 * Math.cos(angle), y: CENTER + RADIUS * 0.66 * Math.sin(angle) };
}

/** A practice prize wheel: tap it to spin. Purely for fun; the real spin happens at the event. */
export function PrizeWheel() {

  const [rotation, setRotation] = useState(0);
  const [isSpinning, setIsSpinning] = useState(false);
  const isStill = useReducedMotion();

  function spin() {

    if (isSpinning) return;
    setIsSpinning(true);
    // At least three full turns, landing on a random wedge.
    setRotation((current) => current + 1080 + Math.floor(Math.random() * WEDGE_COUNT) * (360 / WEDGE_COUNT) + 360 / WEDGE_COUNT / 2);
  }

  return (
    <div className={styles.wrap}>
      <button type="button" className={styles.wheelButton} onClick={spin} aria-label="Give the practice wheel a spin">
        <svg viewBox="0 0 200 200" className={styles.pointer} aria-hidden="true">
          <path d="M88 0h24l-12 22z" />
        </svg>
        <motion.svg
          viewBox="0 0 200 200"
          className={styles.wheel}
          animate={{ rotate: rotation }}
          transition={{ duration: isStill ? 0.4 : 3.2, ease: [0.12, 0.8, 0.2, 1] }}
          onAnimationComplete={() => setIsSpinning(false)}
          aria-hidden="true"
        >
          <circle cx={CENTER} cy={CENTER} r={RADIUS + 3} className={styles.rim} />
          {Array.from({ length: WEDGE_COUNT }, (_, index) => {

            const point = starPoint(index);
            return (
              <g key={index}>
                <path d={wedgePath(index)} fill={WEDGE_FILLS[index % WEDGE_FILLS.length]} className={styles.wedge} />
                <circle cx={point.x} cy={point.y} r={index % 2 ? 6 : 9} fill={WEDGE_MARKS[index % WEDGE_MARKS.length]} />
              </g>
            );
          })}
          {Array.from({ length: WEDGE_COUNT }, (_, index) => {

            const angle = index * ((Math.PI * 2) / WEDGE_COUNT) - Math.PI / 2;
            return <circle key={index} cx={CENTER + (RADIUS + 1) * Math.cos(angle)} cy={CENTER + (RADIUS + 1) * Math.sin(angle)} r={3} className={styles.peg} />;
          })}
        </motion.svg>
        <span className={styles.hub} aria-hidden="true">Spin</span>
      </button>
      <p className={styles.caption} aria-live="polite">{isSpinning ? "Round and round it goes" : "Tap for a practice spin"}</p>
    </div>
  );
}
