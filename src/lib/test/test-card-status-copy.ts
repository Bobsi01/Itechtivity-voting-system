import assert from 'node:assert/strict';
import { describeCardStatus, wasCardSold } from '../cards/status-copy';

const unused = { total: 6, redeemed: 0 };
const partly = { total: 6, redeemed: 3 };
const full = { total: 6, redeemed: 6 };

assert.equal(
  describeCardStatus('ACTIVATED', partly, true).detail,
  'This card is registered and can vote. Each unused stub below is still good for one vote.'
);

// check-2: a fully used card does not say it can vote
for (const isVotingOpen of [true, false]) {
  assert.equal(describeCardStatus('ACTIVATED', full, isVotingOpen).detail, 'All six stubs on this card are used. It cannot vote again.');
}

// close-5: while voting is frozen nothing says the card can vote
assert.equal(describeCardStatus('ACTIVATED', unused, false).detail, 'This card is registered. Voting is closed now, so its stubs cannot be used.');
assert.equal(describeCardStatus('GENERATED', unused, false).detail, 'This card was printed but not registered. Voting is closed now.');
assert.ok(describeCardStatus('GENERATED', unused, true).detail.includes('registration counter'));

// A void card reads as void first, whatever its stubs or the voting switch say
for (const isVotingOpen of [true, false]) {
  const copy = describeCardStatus('VOID', full, isVotingOpen);
  assert.equal(copy.label, 'Void');
  assert.equal(copy.detail, 'Event staff cancelled this card. None of its stubs can be used. Ask at the registration counter.');
}

// check-3: only a sold card has an owner to show, and a voided card keeps its sale
assert.equal(wasCardSold({ status: 'GENERATED', activatedAt: null }), false);
assert.equal(wasCardSold({ status: 'VOID', activatedAt: null }), false);
assert.equal(wasCardSold({ status: 'VOID', activatedAt: '2026-12-24T00:00:00.000Z' }), true);
assert.equal(wasCardSold({ status: 'ACTIVATED', activatedAt: null }), true);

console.log('PASS public card status: used up and closed voting are said, void comes first, no owner for unsold cards.');
