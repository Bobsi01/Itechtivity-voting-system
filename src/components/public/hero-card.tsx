"use client";

import { useEffect, useState, type PointerEvent } from "react";
import { motion, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import { BingoCardArt } from "./bingo-card-art";
import styles from "./hero-card.module.css";

const HERO_STICKERS = 11;

export function HeroCard() {

  const prefersReducedMotion = useReducedMotion();
  const [stickerCount, setStickerCount] = useState(prefersReducedMotion ? HERO_STICKERS : 0);
  const tiltX = useSpring(useMotionValue(0), { stiffness: 120, damping: 18 });
  const tiltY = useSpring(useMotionValue(0), { stiffness: 120, damping: 18 });

  // Stickers press on once after load: the page's single unprompted animation.
  useEffect(() => {

    const timer = window.setTimeout(() => setStickerCount(HERO_STICKERS), prefersReducedMotion ? 0 : 650);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion]);

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {

    if (event.pointerType !== "mouse" || prefersReducedMotion) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const relativeX = (event.clientX - bounds.left) / bounds.width - 0.5;
    const relativeY = (event.clientY - bounds.top) / bounds.height - 0.5;
    tiltX.set(relativeY * -10);
    tiltY.set(relativeX * 12);
  }

  function handlePointerLeave() {

    tiltX.set(0);
    tiltY.set(0);
  }

  return (
    <div className={styles.stage} onPointerMove={handlePointerMove} onPointerLeave={handlePointerLeave}>
      <motion.div
        className={styles.card}
        initial={prefersReducedMotion ? false : { opacity: 0, y: 48, rotate: -11 }}
        animate={{ opacity: 1, y: 0, rotate: -5 }}
        transition={{ type: "spring", stiffness: 70, damping: 16, delay: 0.1 }}
        style={{ rotateX: tiltX, rotateY: tiltY }}
      >
        <BingoCardArt
          stickerCount={stickerCount}
          isActivated={false}
          tornSlot={null}
          label="Illustration of the Itechtivity bingo card: 52 booth sticker spots around a CSD block, with six award stubs along the bottom."
          className={styles.art}
        />
      </motion.div>
    </div>
  );
}
