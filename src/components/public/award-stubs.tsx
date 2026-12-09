"use client";

import { motion } from "motion/react";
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
          style={{ rotate: index % 2 === 0 ? -1.2 : 1 }}
          whileTap={{ rotate: index % 2 === 0 ? -5 : 5, y: 6 }}
          whileHover={{ y: -4 }}
          transition={{ type: "spring", stiffness: 380, damping: 20 }}
        >
          <span className={styles.slot}>
            <span className={styles.slotLabel}>Stub</span>
            {award.slotNumber}
          </span>
          <h3>{award.title}</h3>
          <p>{award.description || "Criteria will be announced by the event team."}</p>
        </motion.li>
      ))}
    </ul>
  );
}
