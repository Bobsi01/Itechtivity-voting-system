"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { getBoothCode } from "@/lib/pdf/booth-grid";

/*
 * Illustration of the printed bingo card. Cell positions come from the same
 * getBoothCode() the PDF renderer uses, so the drawing matches the paper card.
 * All dimensions are in a 400 x 574 box, the card's 100 x 143.5 mm aspect.
 */
const CARD_WIDTH = 400;
const CARD_HEIGHT = 574;
const GRID_X = 16;
const GRID_Y = 72;
const CELL = 46;
const STUB_TOP = 446;
const STUB_WIDTH = CARD_WIDTH / 6;
const STUB_COUNT = 6;

interface GridCell {
  code: string;
  centerX: number;
  centerY: number;
  cellX: number;
  cellY: number;
}

function buildGridCells(): GridCell[] {

  const cells: GridCell[] = [];

  for (let row = 0; row < 7; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const code = getBoothCode(row, column);
      if (!code) continue;
      const cellX = GRID_X + column * CELL;
      const cellY = GRID_Y + row * CELL;
      cells.push({ code, cellX, cellY, centerX: cellX + CELL / 2, centerY: cellY + CELL / 2 + 4 });
    }
  }

  return cells;
}

// Fixed pseudo-random order so stickers land in a believable, scattered
// sequence that is identical on the server and the client.
function buildStickerOrder(cells: readonly GridCell[]): GridCell[] {

  let seed = 2027;
  const shuffled = [...cells];

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const swapIndex = seed % (index + 1);
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }

  return shuffled;
}

function getStickerTilt(code: string): number {

  const digits = Number(code.slice(3));
  return ((digits * 37) % 29) - 14;
}

// A nonfunctional QR-like mark: three finder squares plus a deterministic fill.
export function buildQrPath(size: number, seedText: string): string {

  const modules = 11;
  const unit = size / modules;
  let seed = Array.from(seedText).reduce((total, character) => total + character.charCodeAt(0), 7);
  const squares: string[] = [];

  const isFinder = (x: number, y: number) =>
    (x < 3 && y < 3) || (x > modules - 4 && y < 3) || (x < 3 && y > modules - 4);

  for (let y = 0; y < modules; y += 1) {
    for (let x = 0; x < modules; x += 1) {
      if (!isFinder(x, y)) {
        seed = (seed * 9301 + 49297) % 233280;
        if (seed / 233280 < 0.48) continue;
      }
      squares.push(`M${(x * unit).toFixed(2)} ${(y * unit).toFixed(2)}h${unit.toFixed(2)}v${unit.toFixed(2)}h-${unit.toFixed(2)}z`);
    }
  }

  return squares.join("");
}

const GRID_CELLS = buildGridCells();
const STICKER_ORDER = buildStickerOrder(GRID_CELLS);
const MASTER_QR = buildQrPath(52, "CSD-MASTER");
const STUB_QR = Array.from({ length: STUB_COUNT }, (_, index) => buildQrPath(34, `STUB-${index + 1}`));

export interface BingoCardArtProps {
  stickerCount: number;
  isActivated: boolean;
  tornSlot: number | null;
  label: string;
  className?: string;
}

export function BingoCardArt({ stickerCount, isActivated, tornSlot, label, className }: BingoCardArtProps) {

  const stickers = STICKER_ORDER.slice(0, Math.max(0, Math.min(stickerCount, STICKER_ORDER.length)));

  return (
    <MotionConfig reducedMotion="user">
      <svg
        viewBox={`-24 -24 ${CARD_WIDTH + 48} ${CARD_HEIGHT + 72}`}
        className={className}
        role="img"
        aria-label={label}
        style={{ overflow: "visible" }}
      >
        <g stroke="var(--ink)" strokeWidth="1" fill="none" aria-hidden="true">
          <path d="M-20 0h12M0 -20v12M420 0h-12M400 -20v12M-20 574h12M0 594v-12M420 574h-12M400 594v-12" />
        </g>

        <rect width={CARD_WIDTH} height={CARD_HEIGHT} fill="var(--card)" stroke="var(--ink)" strokeWidth="1.5" />

        <path d="M16 16h368M16 20h368" stroke="var(--ink)" strokeWidth="1" />
        <text x="200" y="45" textAnchor="middle" fill="var(--ink)" fontFamily="var(--font-display)" fontSize="24" fontWeight="800" style={{ fontStretch: "118%" }}>
          ITECHTIVITY 2027
        </text>
        <text x="16" y="60" fill="var(--muted)" fontFamily="var(--font-body)" fontSize="8.5" fontWeight="600" letterSpacing="0.6">
          CSD CAPSTONE EXHIBIT
        </text>
        <text x="384" y="60" textAnchor="end" fill="var(--ink)" fontFamily="var(--font-code)" fontSize="8.5">
          #SAMPLE
        </text>

        <g fontFamily="var(--font-code)" fontSize="7.5" fill="var(--muted)">
          {GRID_CELLS.map((cell) => (
            <g key={cell.code}>
              <rect x={cell.cellX} y={cell.cellY} width={CELL} height={CELL} fill="none" stroke="var(--hair)" strokeWidth="1" />
              <text x={cell.cellX + 4} y={cell.cellY + 10}>{cell.code}</text>
              <circle cx={cell.centerX} cy={cell.centerY} r="13" fill="none" stroke="var(--hair)" strokeDasharray="2 2.5" />
            </g>
          ))}
        </g>

        <g transform={`translate(${GRID_X + 3 * CELL} ${GRID_Y + 2 * CELL})`}>
          <rect width={CELL * 2} height={CELL * 2} fill="var(--ink)" />
          <text x={CELL} y="16" textAnchor="middle" fill="var(--card)" fontFamily="var(--font-display)" fontSize="11" fontWeight="800">CSD</text>
          <path d={MASTER_QR} transform={`translate(${CELL - 26} 22)`} fill="var(--card)" />
        </g>

        <g fontFamily="var(--font-body)" fontSize="9" fill="var(--muted)">
          <text x="16" y="418">Name</text>
          <path d="M46 420h150" stroke="var(--hair)" />
          <text x="210" y="418">Program, year, section</text>
          <path d="M318 420h66" stroke="var(--hair)" />
        </g>

        <path d={`M0 ${STUB_TOP}h${CARD_WIDTH}`} stroke="var(--ink)" strokeWidth="1.2" strokeDasharray="5 4" />

        {Array.from({ length: STUB_COUNT }, (_, index) => {

          const slot = index + 1;
          const isTorn = tornSlot === slot;
          const stubX = index * STUB_WIDTH;

          return (
            <g key={slot}>
              {isTorn && (
                <rect x={stubX + 1} y={STUB_TOP + 1} width={STUB_WIDTH - 2} height={CARD_HEIGHT - STUB_TOP - 2} fill="var(--paper)" />
              )}
              <motion.g
                initial={false}
                animate={isTorn ? { x: 10, y: 46, rotate: 11 } : { x: 0, y: 0, rotate: 0 }}
                transition={{ type: "spring", stiffness: 140, damping: 14 }}
                style={{ transformBox: "fill-box", transformOrigin: "0% 0%" }}
              >
                <rect x={stubX} y={STUB_TOP} width={STUB_WIDTH} height={CARD_HEIGHT - STUB_TOP} fill="var(--card)" stroke={isTorn ? "var(--ink)" : "none"} strokeWidth="1.2" strokeDasharray={isTorn ? "5 4" : undefined} />
                {index > 0 && !isTorn && (
                  <path d={`M${stubX} ${STUB_TOP + 6}V${CARD_HEIGHT}`} stroke="var(--hair)" strokeDasharray="3 3" />
                )}
                <path d={STUB_QR[index]} transform={`translate(${stubX + STUB_WIDTH / 2 - 17} ${STUB_TOP + 16})`} fill="var(--ink)" />
                <text x={stubX + STUB_WIDTH / 2} y={STUB_TOP + 72} textAnchor="middle" fill="var(--ink)" fontFamily="var(--font-code)" fontSize="9" fontWeight="600">
                  SLOT {slot}
                </text>
                <text x={stubX + STUB_WIDTH / 2} y={STUB_TOP + 86} textAnchor="middle" fill="var(--muted)" fontFamily="var(--font-body)" fontSize="7" letterSpacing="0.4">
                  AWARD STUB
                </text>
              </motion.g>
            </g>
          );
        })}

        <AnimatePresence>
          {isActivated && (
            <motion.g
              key="activated"
              initial={{ opacity: 0, scale: 1.5 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.28, ease: [0.2, 0.9, 0.3, 1.2] }}
              style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
            >
              <g transform={`rotate(-8 200 ${STUB_TOP + 112})`}>
                <rect x="108" y={STUB_TOP + 96} width="184" height="32" fill="none" stroke="var(--field)" strokeWidth="2.5" />
                <rect x="112" y={STUB_TOP + 100} width="176" height="24" fill="none" stroke="var(--field)" strokeWidth="1" />
                <text x="200" y={STUB_TOP + 118} textAnchor="middle" fill="var(--field)" fontFamily="var(--font-display)" fontSize="15" fontWeight="800" letterSpacing="2" style={{ fontStretch: "125%" }}>
                  ACTIVATED
                </text>
              </g>
            </motion.g>
          )}
        </AnimatePresence>

        <g>
          <AnimatePresence initial={false}>
            {stickers.map((cell, order) => (
              <motion.g
                key={cell.code}
                initial={{ opacity: 0, scale: 1.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={{ delay: Math.min(order, 24) * 0.035, type: "spring", stiffness: 520, damping: 26 }}
                style={{ transformBox: "fill-box", transformOrigin: "50% 50%" }}
              >
                <g transform={`rotate(${getStickerTilt(cell.code)} ${cell.centerX} ${cell.centerY})`}>
                  <circle cx={cell.centerX + 1.2} cy={cell.centerY + 1.8} r="17" fill="var(--ink)" opacity="0.18" />
                  <circle cx={cell.centerX} cy={cell.centerY} r="17" fill="var(--spot)" stroke="var(--card)" strokeWidth="2.5" />
                  <text x={cell.centerX} y={cell.centerY + 3} textAnchor="middle" fill="var(--ink)" fontFamily="var(--font-code)" fontSize="8.5" fontWeight="600">
                    {cell.code}
                  </text>
                </g>
              </motion.g>
            ))}
          </AnimatePresence>
        </g>
      </svg>
    </MotionConfig>
  );
}
