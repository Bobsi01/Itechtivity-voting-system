interface RepeatGuard {
  isRepeat(payload: string, now: number): boolean;
  settle(payload: string, now: number): void;
}

/**
 * Ignores a code the camera still sees after it got its final answer. The hold restarts on every
 * sighting, so a stub kept in view is read once, and showing it again after `holdMs` is a new scan.
 */
export function createRepeatGuard(holdMs = 3000): RepeatGuard {

  let settledPayload: string | null = null;
  let lastSeenAt = 0;

  return {
    isRepeat: (payload, now) => {

      if (payload !== settledPayload || now - lastSeenAt > holdMs) return false;

      lastSeenAt = now;
      return true;
    },
    settle: (payload, now) => {

      settledPayload = payload;
      lastSeenAt = now;
    },
  };
}
