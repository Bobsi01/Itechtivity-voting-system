/** Wording and tallying for the admin card inspector, kept apart so it can be tested without a browser. */

export interface InspectedVoteStub {
  status: 'INACTIVE' | 'ACTIVATED' | 'REDEEMED' | 'VOID';
  vote: object | null;
}

/** `counted` votes are in the results; `setAside` votes were taken out when the card was voided. */
export function countCardVotes(stubs: InspectedVoteStub[]): { counted: number; setAside: number } {

  return {
    counted: stubs.filter((stub) => stub.status === 'REDEEMED').length,
    setAside: stubs.filter((stub) => stub.status === 'VOID' && stub.vote !== null).length,
  };
}

const describeVotes = (count: number) => (count === 1 ? '1 vote' : `${count} votes`);

export function describeVoidWarning(countedVotes: number, isSold: boolean): string {

  const votes = countedVotes > 0
    ? `Its ${describeVotes(countedVotes)} will no longer count.`
    : 'It has no votes to remove.';

  return `and its stubs stop working right away. ${votes}${isSold ? ' The payment record stays.' : ''} You can restore it later.`;
}

export function describeRestoreWarning(setAsideVotes: number): string {

  const votes = setAsideVotes > 0 ? ` Its ${describeVotes(setAsideVotes)} will count again.` : '';

  return `goes back to its status before it was voided, and its unused stubs can vote again.${votes}`;
}

export function describeStatusChange(cardSerial: string, action: 'VOID' | 'RESTORE', changed: boolean, voteCount: number): string {

  if (!changed) {
    return action === 'VOID' ? `Card ${cardSerial} was already void.` : `Card ${cardSerial} was already restored.`;
  }

  if (action === 'VOID') {
    return voteCount > 0
      ? `Card ${cardSerial} voided. ${describeVotes(voteCount)} removed from the results.`
      : `Card ${cardSerial} voided.`;
  }

  return voteCount > 0
    ? `Card ${cardSerial} restored. ${describeVotes(voteCount)} put back in the results.`
    : `Card ${cardSerial} restored.`;
}

/** Cards voided before votes were removed automatically still have them in the results. */
export function describeStillCounted(countedVotes: number): string {

  return `Still counted on this void card: ${describeVotes(countedVotes)}. To remove, restore the card, then void it again.`;
}

/** Text for one booth square of the card drawing: every slot that voted for that booth. */
export function describeBoothStamp(slotNumbers: number[]): string[] {

  const slots = slotNumbers.map((slot) => `S${slot}`);
  if (slots.length === 1) return [`${slots[0]} VOTED`];

  const lines: string[] = [];
  for (let start = 0; start < slots.length; start += 3) {
    lines.push(slots.slice(start, start + 3).join(' '));
  }

  return [...lines, 'VOTED'];
}

export function describeStudentNumber(buyerType: string, studentNumber: string | null): string {

  if (studentNumber) return studentNumber;

  return buyerType.endsWith('STUDENT') ? 'Not given' : 'N/A (Non-student or guest)';
}
