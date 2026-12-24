import assert from 'node:assert/strict';
import { amountDue, cashShortfall, refundableAmount, startOfManilaDay, summarizeSales } from '@/lib/registration/payment';

assert.equal(amountDue('CASH', 3), 150);
assert.equal(amountDue('GCASH', 2), 100);
assert.equal(amountDue('COMPLIMENTARY', 2), 0);

assert.equal(cashShortfall('CASH', '20', 50), 30);
assert.equal(cashShortfall('CASH', '49.50', 50), 0.5);
assert.equal(cashShortfall('CASH', '0', 50), 50);
assert.equal(cashShortfall('CASH', '1.2.3', 50), 50, 'an amount that is not a number pays nothing');
assert.equal(cashShortfall('CASH', '500', 50), 0);
assert.equal(cashShortfall('CASH', '', 50), 0, 'blank means the exact amount');
assert.equal(cashShortfall('GCASH', '20', 50), 0);

assert.equal(startOfManilaDay(new Date('2026-12-23T15:59:59Z')), '2026-12-22T16:00:00.000Z');
assert.equal(startOfManilaDay(new Date('2026-12-23T16:00:00Z')), '2026-12-23T16:00:00.000Z');

assert.deepEqual(summarizeSales([
  { quantityBought: 2, paymentMethod: 'CASH', amountPaid: 100 },
  { quantityBought: 2, paymentMethod: 'GCASH', amountPaid: 100 },
  { quantityBought: 2, paymentMethod: 'COMPLIMENTARY', amountPaid: 0 },
  { quantityBought: 1, paymentMethod: null, amountPaid: null },
]), { cardsSold: 7, cash: 100, gcash: 100, complimentaryCards: 2, notRecordedCards: 1, refunded: 0 });

// A refund comes out of the total it was paid into, and the cards stay counted as sold
assert.deepEqual(summarizeSales([
  { $id: 'sale-1', quantityBought: 3, paymentMethod: 'CASH', amountPaid: 150 },
  { $id: 'sale-2', quantityBought: 2, paymentMethod: 'GCASH', amountPaid: 100 },
], [
  { transactionId: 'sale-1', refundedAmount: 50 },
  { transactionId: 'sale-1', refundedAmount: 50 },
  { transactionId: 'sale-2', refundedAmount: 50 },
  { transactionId: 'sale-of-another-desk', refundedAmount: 50 },
  { transactionId: 'sale-1', refundedAmount: null },
  { transactionId: 'sale-1' },
]), { cardsSold: 5, cash: 50, gcash: 50, complimentaryCards: 0, notRecordedCards: 0, refunded: 150 });

assert.equal(refundableAmount({ quantityBought: 3, paymentMethod: 'CASH', amountPaid: 150 }), 50);
assert.equal(refundableAmount({ quantityBought: 1, paymentMethod: 'GCASH', amountPaid: 50 }), 50);
assert.equal(refundableAmount({ quantityBought: 2, paymentMethod: 'COMPLIMENTARY', amountPaid: 0 }), 0, 'a free card has nothing to give back');
assert.equal(refundableAmount({ quantityBought: 2, paymentMethod: null, amountPaid: null }), 0, 'an unrecorded payment cannot be refunded here');
assert.equal(refundableAmount({ quantityBought: 0, paymentMethod: 'CASH', amountPaid: 50 }), 0);

console.log('PASS payments: amounts due, short cash, Manila days, desk totals.');
