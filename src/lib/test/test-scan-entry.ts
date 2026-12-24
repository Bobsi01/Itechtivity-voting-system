import assert from 'node:assert/strict';
import { keepsRequestKey } from '@/lib/http/api-error';
import { findStubSerial } from '@/lib/registration/card-serial';
import { isSearchTooShort } from '@/lib/registration/history-search';
import { gateScan } from '@/lib/scanner/scan-gate';
import { describeLostVote, describeVoteFailure } from '@/lib/scanner/vote-failure';

const STUB = 'B27-B01-0001-S1';
const PIN = '9F4A2C8E';
const QR = Buffer.from(`${STUB}|1|AbCdEfGhIjKlMnOpQrStUvWx`).toString('base64url');

function testGate(): void {

  // The pause after an answer is for camera frames only.
  assert.equal(gateScan('camera', false, 2000, 1000), 'wait');
  assert.equal(gateScan('typed', false, 2000, 1000), 'send');
  assert.equal(gateScan('image', false, 2000, 1000), 'send');
  assert.equal(gateScan('camera', false, 2000, 2000), 'send');

  // While a request runs, a camera frame waits and a deliberate entry is told so.
  assert.equal(gateScan('camera', true, 0, 1000), 'wait');
  assert.equal(gateScan('typed', true, 0, 1000), 'busy');
  assert.equal(gateScan('image', true, 0, 1000), 'busy');
}

function testStubSerial(): void {

  for (const input of [`${STUB}.${PIN}`, `#${STUB.toLowerCase()}:${PIN}`, `${STUB} ${PIN}`, QR, STUB]) {
    assert.equal(findStubSerial(input), STUB, input);
  }
  for (const input of [`${STUB}${PIN}`, 'B27-B01-0001', 'MASTER:B27-B01-0001', PIN, 'hello']) {
    assert.equal(findStubSerial(input), null, `${input} names no stub, so nothing that could hold a PIN is shown`);
  }
}

function testFailures(): void {

  // The server's own sentence for this code says neither who to send nor where.
  const unsold = describeVoteFailure(`${STUB}.${PIN}`, 400, {
    error: 'TICKET_NOT_ACTIVATED',
    message: 'Ticket stub has not been activated at the registration desk.',
  });
  assert.equal(unsold.heading, 'Scan rejected');
  assert.equal(unsold.message, 'This card is not sold yet. Send the buyer to the registration desk.');
  assert.equal(unsold.stubSerial, STUB);

  const used = describeVoteFailure(QR, 409, { error: 'TICKET_ALREADY_REDEEMED' });
  assert.equal(used.message, 'This stub was already used. Ask the voter for an unused stub.');
  assert.equal(used.stubSerial, STUB);

  const invalid = { error: 'TAMPERED_OR_INVALID_QR_CODE' };
  for (const card of ['B27-B01-0001', '#B27-B01-0001', 'MASTER:B27-B01-0001']) {
    assert.match(describeVoteFailure(card, 400, invalid).message, /^This is the card code, not a stub\./, card);
  }
  assert.match(describeVoteFailure(STUB, 400, invalid).message, /PIN is missing/);
  assert.match(describeVoteFailure(`${STUB} ${PIN}`, 400, invalid).message, /Put a dot/);
  assert.match(describeVoteFailure(`${STUB}.00000000`, 400, invalid).message, /do not match/);
  assert.match(describeVoteFailure(QR, 400, invalid).message, /QR code is not valid/);
  assert.match(describeVoteFailure('hello', 400, invalid).message, /not a vote stub/);

  for (const input of [`${STUB}.${PIN}`, `${STUB} ${PIN}`, `${STUB}${PIN}`]) {
    const shown = JSON.stringify(describeVoteFailure(input, 400, invalid));
    assert.ok(!shown.includes(PIN), `the PIN is never shown: ${shown}`);
  }

  const ended = describeVoteFailure(`${STUB}.${PIN}`, 401, { error: 'UNAUTHENTICATED' });
  assert.deepEqual([ended.heading, ended.needsSignIn, ended.stubSerial], ['Not sent', true, STUB]);
  for (const error of ['FORBIDDEN_ROLE', 'FORBIDDEN_BOOTH_MISMATCH']) {
    assert.equal(describeVoteFailure(QR, 403, { error }).needsSignIn, true, error);
  }

  const limited = describeVoteFailure(QR, 429, { error: 'RATE_LIMIT_EXCEEDED' }, '30');
  assert.deepEqual([limited.heading, limited.message], ['Not sent', 'Too many attempts. Try again in 30 seconds.']);
  assert.equal(describeVoteFailure(QR, 500, { error: 'VOTE_PROCESSING_ERROR' }).heading, 'Not confirmed');
  assert.equal(describeVoteFailure(QR, 403, { error: 'VOTING_IS_CLOSED' }).heading, 'Not recorded');

  const lost = describeLostVote(`${STUB}.${PIN}`);
  assert.deepEqual([lost.heading, lost.stubSerial, lost.needsSignIn], ['Not confirmed', STUB, false]);
}

function testRequestKey(): void {

  // An answer that never reached the ticket data leaves the earlier attempt still unconfirmed.
  for (const status of [401, 403, 429, 500, 503]) assert.equal(keepsRequestKey(status), true, String(status));
  for (const status of [400, 404, 409]) assert.equal(keepsRequestKey(status), false, String(status));
}

function testSearch(): void {

  assert.equal(isSearchTooShort('z'), true);
  assert.equal(isSearchTooShort('  z '), true);
  assert.equal(isSearchTooShort(''), false, 'an empty search lists the latest sales');
  assert.equal(isSearchTooShort('zo'), false);
}

const failures: string[] = [];
for (const test of [testGate, testStubSerial, testFailures, testRequestKey, testSearch]) {
  try {
    test();
  } catch (error) {
    failures.push(`${test.name}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  }
}
if (failures.length > 0) {
  console.error(`FAIL scan entry\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('PASS scan entry: gate, stub naming, refusals, request keys and short searches.');
