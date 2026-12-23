export interface RankedEntry<T> {
  item: T;
  rank: number;
  isTied: boolean;
}

export interface PodiumPlaceData<T> {
  rank: 1 | 2 | 3;
  entries: T[];
  isTied: boolean;
  /** A tie above used up this place, so nobody holds it. */
  isSkipped: boolean;
}

/**
 * Ranks by votes, giving equal votes the same rank. Tied entries are ordered by code only so the
 * list stays still between refreshes; the organizers decide who wins a tie.
 */
export function rankByVotes<T>(
  items: T[],
  votesOf: (item: T) => number,
  codeOf: (item: T) => string
): RankedEntry<T>[] {

  const sorted = [...items].sort(
    (first, second) => votesOf(second) - votesOf(first) || codeOf(first).localeCompare(codeOf(second))
  );

  return sorted.map((item) => {
    const votes = votesOf(item);
    return {
      item,
      rank: 1 + sorted.filter((other) => votesOf(other) > votes).length,
      isTied: sorted.filter((other) => votesOf(other) === votes).length > 1,
    };
  });
}

export function podiumPlaces<T>(ranked: RankedEntry<T>[]): PodiumPlaceData<T>[] {

  return ([1, 2, 3] as const).map((rank) => {
    const entries = ranked.filter((entry) => entry.rank === rank).map((entry) => entry.item);
    const heldAbove = ranked.filter((entry) => entry.rank < rank).length;

    return { rank, entries, isTied: entries.length > 1, isSkipped: entries.length === 0 && heldAbove >= rank };
  });
}
