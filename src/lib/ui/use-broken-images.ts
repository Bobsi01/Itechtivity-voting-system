import { useCallback, useState } from "react";

/** Remembers the picture addresses that failed to load, so a page can show something else instead. */
export function useBrokenImages() {

  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const markBroken = useCallback((url: string) => setBroken((previous) => new Set(previous).add(url)), []);

  // Returns the address while it can still be shown
  const usableImage = (url: string | null | undefined): string | null => (url && !broken.has(url) ? url : null);

  return { usableImage, markBroken };
}
