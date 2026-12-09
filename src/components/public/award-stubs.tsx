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

const STUB_MARKS = Array.from({ length: 6 }, (_, index) => buildQrPath(44, `STUB-${index + 1}`));

export function AwardStubs({ awards }: AwardStubsProps) {

  if (!awards.length) {
    return (
      <p className={styles.empty}>
        Award categories appear here once the event team confirms them. Your card has six stubs either way.
      </p>
    );
  }

  return (
    <ul className={styles.strip} aria-label="Award categories and their stub slots">
      {awards.map((award, index) => (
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
          <p className={styles.stubFoot}>Award stub {award.slotNumber} of {awards.length}</p>
        </motion.li>
      ))}
    </ul>
  );
}
