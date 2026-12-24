export type ScanSource = 'camera' | 'image' | 'typed';

/** How long the camera stays quiet after an answer, so the volunteer can read it. */
export const CAMERA_HOLD_MS = 1800;

/**
 * Decides what happens to a new entry. A camera frame may be skipped without a word because the next
 * one arrives in a moment; a typed or photo entry happens once, so `busy` has to be said out loud.
 */
export function gateScan(source: ScanSource, isSending: boolean, cameraHoldUntil: number, now: number): 'send' | 'wait' | 'busy' {

  if (source !== 'camera') return isSending ? 'busy' : 'send';

  return isSending || now < cameraHoldUntil ? 'wait' : 'send';
}
