export interface ScopedBoothTally {
  id: string;
  code: string;
  projectTitle: string;
  capstoneCategory: string;
  tableNumber: string | null;
  totalVotes: number;
  awardTallies: Array<{ awardTitle: string; slotNumber: number; count: number }>;
  recentScans: Array<{ awardTitle: string; slotNumber?: number; stubSerial?: string; scannedAt: string }>;
}

export interface AcceptedVote {
  awardTitle: string;
  slotNumber: number;
  stubSerial: string;
  scannedAt: string;
  totalVotesForAward: number;
}

const MAX_RECENT_SCANS = 100;

/**
 * Applies the scanner's own accepted vote to its booth tally so the screen updates without
 * a refetch. totalVotesForAward is this booth's committed count from the vote response, so
 * no other booth's numbers ever enter the scanner. A later server refetch replaces this state.
 */
export function applyVoteToTally(tally: ScopedBoothTally, vote: AcceptedVote): ScopedBoothTally {

  const hasAward = tally.awardTallies.some((entry) => entry.slotNumber === vote.slotNumber);
  const awardTallies = hasAward
    ? tally.awardTallies.map((entry) =>
        entry.slotNumber === vote.slotNumber ? { ...entry, count: vote.totalVotesForAward } : entry)
    : [...tally.awardTallies, { awardTitle: vote.awardTitle, slotNumber: vote.slotNumber, count: vote.totalVotesForAward }]
        .sort((left, right) => left.slotNumber - right.slotNumber);

  // A refetch that landed before this answer may already list the vote.
  const isListed = tally.recentScans.some((scan) => scan.stubSerial === vote.stubSerial);

  return {
    ...tally,
    awardTallies,
    totalVotes: awardTallies.reduce((sum, entry) => sum + entry.count, 0),
    recentScans: isListed
      ? tally.recentScans
      : [
          { awardTitle: vote.awardTitle, slotNumber: vote.slotNumber, stubSerial: vote.stubSerial, scannedAt: vote.scannedAt },
          ...tally.recentScans,
        ].slice(0, MAX_RECENT_SCANS),
  };
}
