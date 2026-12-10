"use client";

import { LazyMotion, domAnimation } from "motion/react";
import type { ReactNode } from "react";

// Public pages animate with the lighter m components and only the DOM animation features,
// instead of the full motion bundle. strict makes a leftover motion component throw in
// development, so a miss is caught before it ships.
export function MotionProvider({ children }: { children: ReactNode }) {

  return (
    <LazyMotion features={domAnimation} strict>
      {children}
    </LazyMotion>
  );
}
