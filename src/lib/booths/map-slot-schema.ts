import { z } from 'zod';
import { MAP_SLOTS } from './map-slots';

export const MapSlotSchema = z.string().trim().refine((slot) => MAP_SLOTS.includes(slot), {
  message: `Map slot must match ${MAP_SLOTS[0]} to ${MAP_SLOTS[MAP_SLOTS.length - 1]}`,
});
