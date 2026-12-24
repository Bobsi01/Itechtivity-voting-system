/** Every box on the venue floor plan, BOX-01 to BOX-52. */
export const MAP_SLOTS: readonly string[] = Array.from(
  { length: 52 },
  (_, index) => `BOX-${String(index + 1).padStart(2, '0')}`
);
