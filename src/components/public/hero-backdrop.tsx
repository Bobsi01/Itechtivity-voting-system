"use client";

import { motion, useReducedMotion, useScroll, useSpring, useTransform, type MotionValue } from "motion/react";
import { buildQrPath } from "./bingo-card-art";
import styles from "./hero-backdrop.module.css";

/*
 * Decorative print-shop layer behind the hero: halftone shading, press marks,
 * and loose stickers and a stub scattered as if they fell off a card.
 * Everything here is aria-hidden and sits beneath the hero text.
 */
const VIEW_WIDTH = 1000;
const VIEW_HEIGHT = 800;
const HALFTONE_STEP = 18;

interface HalftoneSource {
  x: number;
  y: number;
  reach: number;
  maxRadius: number;
}

const HALFTONE_SOURCES: readonly HalftoneSource[] = [
  { x: 900, y: 90, reach: 560, maxRadius: 5.5 },
  { x: 60, y: 430, reach: 260, maxRadius: 4 },
];

function buildHalftonePath(): string {

  const circles: string[] = [];

  for (let y = HALFTONE_STEP / 2; y < VIEW_HEIGHT; y += HALFTONE_STEP) {
    for (let x = HALFTONE_STEP / 2; x < VIEW_WIDTH; x += HALFTONE_STEP) {
      const radius = Math.max(
        ...HALFTONE_SOURCES.map((source) => source.maxRadius * (1 - Math.hypot(x - source.x, y - source.y) / source.reach))
      );
      if (radius < 0.6) continue;
      const r = radius.toFixed(2);
      circles.push(`M${(x - radius).toFixed(2)} ${y}a${r} ${r} 0 1 0 ${(radius * 2).toFixed(2)} 0a${r} ${r} 0 1 0 -${(radius * 2).toFixed(2)} 0`);
    }
  }

  return circles.join("");
}

const HALFTONE_PATH = buildHalftonePath();
const STRAY_STUB_QR = buildQrPath(40, "STRAY-STUB-4");

interface LooseSticker {
  code: string;
  className: string;
  drift: number;
  tilt: number;
}

const LOOSE_STICKERS: readonly LooseSticker[] = [
  { code: "CS-07", className: styles.stickerA, drift: -140, tilt: -16 },
  { code: "CS-19", className: styles.stickerB, drift: -70, tilt: 11 },
  { code: "CS-33", className: styles.stickerC, drift: -190, tilt: -6 },
  { code: "CS-48", className: styles.stickerD, drift: -110, tilt: 19 },
];

// Springs smooth the wheel's stepped scroll so the layers glide instead of jumping.
function useDrift(scrollY: MotionValue<number>, distance: number, isStill: boolean) {

  const target = useTransform(scrollY, [0, 900], [0, isStill ? 0 : distance]);
  return useSpring(target, { stiffness: 60, damping: 20, mass: 0.6 });
}

function DriftingSticker({ sticker, scrollY, isStill }: { sticker: LooseSticker; scrollY: MotionValue<number>; isStill: boolean }) {

  const y = useDrift(scrollY, sticker.drift, isStill);

  return (
    <motion.span className={`${styles.sticker} ${sticker.className}`} style={{ y, rotate: sticker.tilt }}>
      {sticker.code}
    </motion.span>
  );
}

export function HeroBackdrop() {

  const isStill = Boolean(useReducedMotion());
  const { scrollY } = useScroll();
  const halftoneY = useDrift(scrollY, 90, isStill);
  const stubY = useDrift(scrollY, -160, isStill);

  return (
    <div className={styles.backdrop} aria-hidden="true">
      <motion.svg
        className={styles.halftone}
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="xMaxYMin meet"
        style={{ y: halftoneY }}
      >
        <path d={HALFTONE_PATH} />
      </motion.svg>

      <span className={styles.perforation} />

      <svg className={`${styles.mark} ${styles.registrationTop}`} viewBox="0 0 40 40">
        <circle cx="20" cy="20" r="11" />
        <circle cx="20" cy="20" r="5" />
        <path d="M20 0v40M0 20h40" />
      </svg>
      <svg className={`${styles.mark} ${styles.registrationBottom}`} viewBox="0 0 40 40">
        <circle cx="20" cy="20" r="11" />
        <circle cx="20" cy="20" r="5" />
        <path d="M20 0v40M0 20h40" />
      </svg>

      <span className={`${styles.crop} ${styles.cropTopLeft}`} />
      <span className={`${styles.crop} ${styles.cropTopRight}`} />
      <span className={`${styles.crop} ${styles.cropBottomLeft}`} />
      <span className={`${styles.crop} ${styles.cropBottomRight}`} />

      <motion.div className={styles.strayStub} style={{ y: stubY, rotate: -24 }}>
        <svg viewBox="0 0 72 104">
          <path d={STRAY_STUB_QR} transform="translate(16 12)" />
        </svg>
        <span>SLOT 4</span>
      </motion.div>

      {LOOSE_STICKERS.map((sticker) => (
        <DriftingSticker key={sticker.code} sticker={sticker} scrollY={scrollY} isStill={isStill} />
      ))}
    </div>
  );
}
