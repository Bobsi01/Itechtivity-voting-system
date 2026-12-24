import assert from 'node:assert/strict';
import { getShortSummary, type ShortSummaryInput } from '../audit/short-summary';

const actor = { actorName: 'Ada Admin', actorEmail: 'admin@example.test', actorRole: 'ADMIN' };

function title(action: string, details: unknown, summary = ''): string {

  return getShortSummary({ ...actor, action, details, summary } satisfies ShortSummaryInput);
}

// close-4: a sale shows the quantity the bind route stored, not "1 Card(s)"
assert.equal(title('REGISTRATION_BIND', { buyerName: 'range sale', quantity: 20 }), '20 cards, range sale');
assert.equal(title('REGISTRATION_BIND', { buyerName: 'Leo Paz', quantity: 1 }), '1 card, Leo Paz');
assert.equal(title('REGISTRATION_BIND', { buyerName: 'Kim Dee', cardCount: 4 }), '4 cards, Kim Dee');
assert.equal(title('REGISTRATION_BIND', { buyerName: 'Ella Tan', serials: ['A', 'B', 'C'] }), '3 cards, Ella Tan');
assert.equal(
  title('REGISTRATION_BIND', null, 'Desk (REGISTRATION) registered and activated 5 Bingo Card(s) for Leo Paz (BSCS 1 A).'),
  '5 cards, Leo Paz'
);
assert.equal(title('REGISTRATION_BIND', { buyerName: 'No Count' }), 'Cards sold, No Count');

// setup-10: event switches and programs say what changed, in full and starting with a capital
const pauseSummary = 'Ada Admin (ADMIN) paused event registration: all cashier card sales and activations paused.';
assert.equal(title('ADMIN_PAUSE_REGISTRATION', { previous: true, current: false }, pauseSummary), 'Registration paused');
assert.equal(title('ADMIN_OPEN_REGISTRATION', { previous: false, current: true }), 'Registration opened');

assert.equal(title('ADMIN_PROGRAM_UPSERT', { programId: 'p', code: 'QAT', name: 'BS in QA', order: 0 }), 'Added program QAT');
assert.equal(title('ADMIN_PROGRAM_UPSERT', { programId: 'p', code: 'QAT', updates: { isActive: false } }), 'Hid program QAT');
assert.equal(title('ADMIN_PROGRAM_UPSERT', { programId: 'p', code: 'QAT', updates: { isActive: true } }), 'Showed program QAT');
assert.equal(title('ADMIN_PROGRAM_UPSERT', { programId: 'p', code: 'QAT', updates: { name: 'New' } }), 'Updated program QAT');
assert.equal(title('ADMIN_PROGRAM_UPSERT', { programId: 'p', code: 'QAT', name: 'BS in QA', deleted: true }), 'Removed program QAT');
assert.equal(title('ADMIN_PROGRAM_UPSERT', { programId: 'p', deleted: true }), 'Removed a program');
assert.equal(title('ADMIN_PROGRAM_UPSERT', null), 'Changed a program');

const longSummary = 'Ada Admin (ADMIN) changed the venue event mode so that the site runs on the larger size until tonight.';
assert.equal(title('ADMIN_UNKNOWN', {}, longSummary), 'Changed the venue event mode so that the site runs on the larger size until tonight.');

// Titles added by the void and account fixes stay as they are
assert.equal(title('ADMIN_VOID_CARD', { cardSerial: 'B27-B01-0024', voteCount: 4 }), 'Voided Card #B27-B01-0024');
assert.equal(title('ADMIN_RESTORE_CARD', { cardSerial: 'B27-B01-0024', voteCount: 4 }), 'Restored Card #B27-B01-0024');
assert.equal(title('ADMIN_BOOTH_MEMBER_REMOVE', { email: 'a@example.test' }), 'Removed booth account: a@example.test');
assert.equal(title('ADMIN_BOOTH_MEMBER_EMAIL', { previousEmail: 'a@example.test', email: 'b@example.test' }), 'Changed booth email to: b@example.test');
assert.equal(title('ADMIN_REFUND_CARD', { cardSerial: 'B27-B01-0024', amount: 50 }), 'Refunded Card #B27-B01-0024');

console.log('PASS audit titles: real quantities, plain words for switches and programs, nothing cut.');
