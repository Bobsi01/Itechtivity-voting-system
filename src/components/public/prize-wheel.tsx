"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import styles from "./prize-wheel.module.css";

const WEDGE_COUNT = 8;
const WEDGE_ANGLE = 360 / WEDGE_COUNT;
const RADIUS = 96;
const CENTER = 100;

// Wedge fills cycle through the event inks so the wheel reads as printed, not as a casino prop.
const WEDGE_FILLS = ["var(--spot)", "var(--field)", "var(--card)", "var(--field-deep)"];
const WEDGE_MARKS = ["var(--ink)", "var(--spot)", "var(--field)", "var(--spot)"];

// Even wedges are prizes, odd wedges are "try again", so the result follows where the wheel stops.
const isWinningWedge = (index: number) => index % 2 === 0;

const CONFETTI_COLORS = ["var(--spot)", "var(--field)", "var(--card)", "var(--ink)", "var(--spot)"];
const CONFETTI_PIECES = 22;

type SpinResult = "win" | "miss" | null;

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

function markPoint(index: number): { x: number; y: number } {

  const angle = (index + 0.5) * ((Math.PI * 2) / WEDGE_COUNT) - Math.PI / 2;
  return { x: CENTER + RADIUS * 0.66 * Math.cos(angle), y: CENTER + RADIUS * 0.66 * Math.sin(angle) };
}

// The pointer sits at the top; turning the wheel clockwise by `rotation` brings this wedge under it.
function wedgeUnderPointer(rotation: number): number {

  const pointerAngle = (360 - (rotation % 360)) % 360;
  return Math.floor(pointerAngle / WEDGE_ANGLE) % WEDGE_COUNT;
}

function Confetti() {

  // Fixed per burst: each piece flies out at its own angle, distance, spin and size.
  const [pieces] = useState(() => Array.from({ length: CONFETTI_PIECES }, (_, index) => {

    const angle = (index / CONFETTI_PIECES) * Math.PI * 2 + Math.random() * 0.4;
    const distance = 70 + Math.random() * 70;
    return {
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance - 30,
      rotate: Math.random() * 540 - 270,
      color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
      isRound: index % 3 === 0,
    };
  }));

  return (
    <span className={styles.confetti} aria-hidden="true">
      {pieces.map((piece, index) => (
        <motion.span
          key={index}
          className={piece.isRound ? styles.dot : styles.strip}
          style={{ background: piece.color }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 0.6 }}
          animate={{ x: piece.x, y: [0, piece.y, piece.y + 60], opacity: [1, 1, 0], rotate: piece.rotate, scale: 1 }}
          transition={{ duration: 1.4, ease: "easeOut", times: [0, 0.55, 1] }}
        />
      ))}
    </span>
  );
}

/** A practice prize wheel: tap it to spin. Lands on a prize (with confetti) or on try again. */
export function PrizeWheel() {

  const [rotation, setRotation] = useState(0);
  const [isSpinning, setIsSpinning] = useState(false);
  const [result, setResult] = useState<SpinResult>(null);
  const [burst, setBurst] = useState(0);
  const isStill = useReducedMotion();
  const spinTimer = useRef(0);
  const spinSeconds = isStill ? 0.4 : 3;

  useEffect(() => () => window.clearTimeout(spinTimer.current), []);

  function spin() {

    if (isSpinning) return;
    // At least three full turns, stopping in the middle of a random wedge. The result is known
    // up front and revealed when the spin's fixed duration has passed.
    const target = rotation - (rotation % 360) + 1080 + Math.floor(Math.random() * WEDGE_COUNT) * WEDGE_ANGLE + WEDGE_ANGLE / 2;
    const didWin = isWinningWedge(wedgeUnderPointer(target));

    setRotation(target);
    setIsSpinning(true);
    setResult(null);
    spinTimer.current = window.setTimeout(() => {

      setIsSpinning(false);
      setResult(didWin ? "win" : "miss");
      if (didWin) setBurst((count) => count + 1);
    }, spinSeconds * 1000);
  }

  const caption = isSpinning
    ? "Round and round it goes"
    : result === "win"
      ? "Winner! At the event, that is merch in your hands."
      : result === "miss"
        ? "So close. Try again!"
        : "Tap the wheel for a practice spin";

  return (
    <div className={styles.wrap}>
      <div className={styles.stage}>
        <button type="button" className={styles.wheelButton} onClick={spin} aria-label="Give the practice wheel a spin">
          <svg viewBox="0 0 200 200" className={styles.pointer} aria-hidden="true">
            <path d="M88 0h24l-12 22z" />
          </svg>
          <motion.svg
            viewBox="0 0 200 200"
            className={styles.wheel}
            animate={{ rotate: rotation }}
            transition={{ duration: spinSeconds, ease: [0.12, 0.8, 0.2, 1] }}
            aria-hidden="true"
          >
            <circle cx={CENTER} cy={CENTER} r={RADIUS + 3} className={styles.rim} />
            {Array.from({ length: WEDGE_COUNT }, (_, index) => {

              const point = markPoint(index);
              return (
                <g key={index}>
                  <path d={wedgePath(index)} fill={WEDGE_FILLS[index % WEDGE_FILLS.length]} className={styles.wedge} />
                  <circle cx={point.x} cy={point.y} r={isWinningWedge(index) ? 9 : 6} fill={WEDGE_MARKS[index % WEDGE_MARKS.length]} />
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
        {!isStill && burst > 0 && result === "win" && <Confetti key={burst} />}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.p
          key={caption}
          className={styles.caption}
          data-result={isSpinning ? undefined : result ?? undefined}
          aria-live="polite"
          initial={isStill ? false : { opacity: 0, y: 6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={isStill ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -4 }}
          transition={isStill ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 26 }}
        >
          {caption}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}
