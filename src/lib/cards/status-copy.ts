export type CardStatusName = 'GENERATED' | 'ACTIVATED' | 'VOID';

export interface CardStatusCopy {
  label: string;
  detail: string;
}

/** What the public checker says about a card. A voided card reads as void whatever else is true. */
export function describeCardStatus(
  status: CardStatusName,
  stubs: { total: number; redeemed: number } | undefined,
  isVotingOpen: boolean
): CardStatusCopy {

  if (status === 'VOID') {
    return { label: 'Void', detail: 'Event staff cancelled this card. None of its stubs can be used. Ask at the registration counter.' };
  }

  if (status === 'GENERATED') {
    const nextStep = isVotingOpen ? 'Take it to the registration counter before you vote.' : 'Voting is closed now.';
    return { label: 'Not activated', detail: `This card was printed but not registered. ${nextStep}` };
  }

  let detail = 'This card is registered and can vote. Each unused stub below is still good for one vote.';
  if (stubs && stubs.redeemed === stubs.total) {
    detail = 'All six stubs on this card are used. It cannot vote again.';
  } else if (!isVotingOpen) {
    detail = 'This card is registered. Voting is closed now, so its stubs cannot be used.';
  }

  return { label: 'Activated', detail };
}

/** A sale stamps the activation time, and voiding keeps it. */
export function wasCardSold(card: { status: CardStatusName; activatedAt: string | null }): boolean {

  return card.status === 'ACTIVATED' || card.activatedAt !== null;
}
