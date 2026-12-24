import {
  buildStubClaimOperation,
  CORE_TABLES,
  deriveTallyRowId,
  StubStatus,
  type BoothAwardTallyRow,
  type StagedOperation,
  type TicketStubRow,
  type VoteRow,
} from '@/lib/db/tablesdb';

/*
 * A stub with status VOID and a vote row is a vote that has been taken out of the tallies.
 * A REDEEMED stub is one whose vote is still counted, including on cards voided before votes
 * were taken out, so restoring such a card must leave it alone.
 */

export interface StubChangePlan {
  operations: StagedOperation[];
  /** Votes to subtract from, or add back to, the tallies. */
  movedVotes: VoteRow[];
}

function moveStub(stub: TicketStubRow, status: StubStatus): StagedOperation[] {

  return [
    buildStubClaimOperation(stub),
    { action: 'update', tableId: CORE_TABLES.TICKET_STUBS, rowId: stub.$id, data: { status } },
  ];
}

export function planStubVoid(stubs: TicketStubRow[], votes: VoteRow[]): StubChangePlan {

  const voteByStubId = new Map(votes.map((vote) => [vote.ticketStubId, vote]));
  const plan: StubChangePlan = { operations: [], movedVotes: [] };

  for (const stub of stubs) {
    const vote = voteByStubId.get(stub.$id);

    // A used stub with no vote row has nothing to take out, and must not come back as unused.
    if (stub.status === StubStatus.VOID || (stub.status === StubStatus.REDEEMED && !vote)) {
      continue;
    }

    plan.operations.push(...moveStub(stub, StubStatus.VOID));
    if (vote) plan.movedVotes.push(vote);
  }

  return plan;
}

export function planStubRestore(stubs: TicketStubRow[], votes: VoteRow[], isSold: boolean): StubChangePlan {

  const voteByStubId = new Map(votes.map((vote) => [vote.ticketStubId, vote]));
  const unusedStatus = isSold ? StubStatus.ACTIVATED : StubStatus.INACTIVE;
  const plan: StubChangePlan = { operations: [], movedVotes: [] };

  for (const stub of stubs) {
    if (stub.status !== StubStatus.VOID) continue;

    const vote = voteByStubId.get(stub.$id);
    plan.operations.push(...moveStub(stub, vote ? StubStatus.REDEEMED : unusedStatus));
    if (vote) plan.movedVotes.push(vote);
  }

  return plan;
}

/**
 * Turns the moved votes into relative tally changes, so votes committing for other cards at the
 * same time are not overwritten. A removal never takes a tally below zero.
 */
export function planTallyChange(
  movedVotes: VoteRow[],
  tallies: BoothAwardTallyRow[],
  direction: 'remove' | 'putBack'
): StagedOperation[] {

  const changes = new Map<string, { boothId: string; awardId: string; count: number }>();
  for (const vote of movedVotes) {
    const rowId = deriveTallyRowId(vote.boothId, vote.awardId);
    const change = changes.get(rowId) ?? { boothId: vote.boothId, awardId: vote.awardId, count: 0 };
    change.count += 1;
    changes.set(rowId, change);
  }

  const tallyById = new Map(tallies.map((tally) => [tally.$id, tally]));
  const operations: StagedOperation[] = [];
  const tableId = CORE_TABLES.BOOTH_AWARD_TALLIES;

  for (const [rowId, { boothId, awardId, count }] of changes) {
    const tally = tallyById.get(rowId);

    if (direction === 'putBack') {
      operations.push(tally
        ? { action: 'increment', tableId, rowId, data: { column: 'voteCount', value: count } }
        : { action: 'create', tableId, rowId, data: { boothId, awardId, voteCount: count } });
      continue;
    }

    const value = Math.min(count, tally?.voteCount ?? 0);
    if (value > 0) {
      operations.push({ action: 'decrement', tableId, rowId, data: { column: 'voteCount', value, min: 0 } });
    }
  }

  return operations;
}
