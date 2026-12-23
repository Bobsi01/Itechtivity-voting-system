import { z } from 'zod';

const MAP_SLOT_COUNT = 52;

/** Every box on the venue floor plan, BOX-01 to BOX-52. */
export const MAP_SLOTS: readonly string[] = Array.from(
  { length: MAP_SLOT_COUNT },
  (_, index) => `BOX-${String(index + 1).padStart(2, '0')}`
);

export const MapSlotSchema = z.string().trim().refine((slot) => MAP_SLOTS.includes(slot), {
  message: `Map slot must match ${MAP_SLOTS[0]} to ${MAP_SLOTS[MAP_SLOT_COUNT - 1]}`,
});
