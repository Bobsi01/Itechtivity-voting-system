"use client";

import { motion } from "motion/react";
import { buildQrPath } from "./bingo-card-art";
import styles from "./award-stubs.module.css";

export interface AwardStubItem {
  id: string;
  slotNumber: number;
  title: string;
  description: string | null;
}

interface AwardStubsProps {
  awards: readonly AwardStubItem[];
}

const PENDING_AWARDS: readonly AwardStubItem[] = Array.from({ length: 6 }, (_, index) => ({
  id: `pending-${index + 1}`,
  slotNumber: index + 1,
  title: "Award to be announced",
  description: "The event team names this award before the exhibit opens.",
}));

const STUB_MARKS = Array.from({ length: 6 }, (_, index) => buildQrPath(44, `STUB-${index + 1}`));

export function AwardStubs({ awards }: AwardStubsProps) {

  // Until the awards are confirmed (or when they cannot be loaded), still show the six stubs
  // every card carries, so the section explains the slots instead of disappearing.
  const items: readonly AwardStubItem[] = awards.length ? awards : PENDING_AWARDS;

  return (
    <ul className={styles.strip} aria-label="Award categories and their stub slots">
      {items.map((award, index) => (
        <motion.li
          key={award.id}
          className={styles.stub}
          style={{ rotate: index % 2 === 0 ? -1.4 : 1.1 }}
          whileHover={{ y: -6, rotate: 0 }}
          whileTap={{ y: 10, rotate: index % 2 === 0 ? -6 : 6 }}
          transition={{ type: "spring", stiffness: 320, damping: 22 }}
        >
          <div className={styles.stubTop}>
            <span className={styles.slot}>{award.slotNumber}</span>
            <svg className={styles.mark} viewBox="0 0 44 44" aria-hidden="true">
              <path d={STUB_MARKS[(award.slotNumber - 1 + 6) % 6]} />
            </svg>
          </div>
          <h3>{award.title}</h3>
          <p>{award.description || "Criteria will be announced by the event team."}</p>
          <p className={styles.stubFoot}>Award stub {award.slotNumber} of {items.length}</p>
        </motion.li>
      ))}
    </ul>
  );
}
