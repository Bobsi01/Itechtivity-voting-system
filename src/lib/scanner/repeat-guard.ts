interface RepeatGuard {
  isRepeat(payload: string, now?: number): boolean;
  settle(payload: string, now?: number): void;
}

/**
 * Ignores codes the camera still sees after they got their final answer. The hold restarts on every
 * sighting, so a stub kept in view is read once, and showing it again after `holdMs` is a new scan.
 * Each code has its own hold because a strip of stubs can put several in view.
 */
export function createRepeatGuard(holdMs = 3000): RepeatGuard {

  const lastSeenAt = new Map<string, number>();

  return {
    isRepeat: (payload, now = Date.now()) => {

      const seenAt = lastSeenAt.get(payload);
      if (seenAt === undefined || now - seenAt > holdMs) return false;

      lastSeenAt.set(payload, now);
      return true;
    },
    settle: (payload, now = Date.now()) => {

      for (const [code, seenAt] of lastSeenAt) {
        if (now - seenAt > holdMs) lastSeenAt.delete(code);
      }
      lastSeenAt.set(payload, now);
    },
  };
}
