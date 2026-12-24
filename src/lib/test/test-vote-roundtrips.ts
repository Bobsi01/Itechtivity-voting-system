import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { TablesDB } from 'node-appwrite';

// Non-placeholder values make the broadcast helpers attempt a network write, which the
// prototype mock below turns into a promise that never settles (assertion h).
process.env.NEXTAUTH_SECRET = 'isolated-vote-roundtrip-session-secret-value';
process.env.EVENT_HMAC_SECRET = 'isolated-vote-roundtrip-qr-signature-secret';
process.env.APPWRITE_API_KEY = 'isolated-roundtrip-test-key';
process.env.APPWRITE_ENDPOINT = 'https://roundtrip.invalid/v1';

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession } = require('../auth/session') as typeof import('../auth/session');
const { encodeStubPayload } = require('../crypto/stub-tokens') as typeof import('../crypto/stub-tokens');
const { fingerprintRequest, buildScopedIdempotencyKey, encodeIdempotencyResponse } =
  require('../security/idempotency') as typeof import('../security/idempotency');
const { rateLimiter } = require('../security/rate-limiter') as typeof import('../security/rate-limiter');
const { POST } = require('../../app/api/vote/route') as typeof import('../../app/api/vote/route');

const BOOTH_ID = 'booth-roundtrip-01';
const AWARD_ID = 'award-roundtrip-01';
const STUB_SERIAL = 'B27-RT01-0001-S1';
const IDEMPOTENCY_KEY = 'roundtrip-key-0001';

const account = {
  $id: 'user-roundtrip-01',
  $updatedAt: '2026-12-10T00:00:00.000Z',
  email: 'roundtrip@example.test',
  fullName: 'Round Trip',
  role: 'EXHIBITOR' as const,
  boothId: BOOTH_ID,
};

interface Scenario {
  isVotingOpen: boolean;
  receiptBody: string | null;
  stubStatus?: string;
  cardStatus?: string;
}

let scenario: Scenario = { isVotingOpen: true, receiptBody: null };
let callLog: Array<{ method: string; tableId?: string; depth: number }> = [];
let stagedOperations: Array<Record<string, unknown>> = [];
let finishedDepth = 0;
let maxDepth = 0;

// A call's depth is one more than the deepest call that had finished when it started,
// so calls issued together in Promise.all share a depth and sequential calls do not.
async function tracked<T>(method: string, tableId: string | undefined, result: () => T): Promise<T> {

  const depth = finishedDepth + 1;
  maxDepth = Math.max(maxDepth, depth);
  callLog.push({ method, tableId, depth });
  await new Promise((resolve) => setImmediate(resolve));
  finishedDepth = Math.max(finishedDepth, depth);
  return result();
}

function resetTracking(next: Scenario): void {

  scenario = next;
  callLog = [];
  stagedOperations = [];
  finishedDepth = 0;
  maxDepth = 0;
  rateLimiter.reset(`vote-input:${account.$id}:${account.$updatedAt}`);
  rateLimiter.reset(`vote:${BOOTH_ID}`);
}

function rowFor(tableId: string, rowId: string): Record<string, unknown> {

  switch (tableId) {
    case CORE_TABLES.USERS:
      return account;
    case CORE_TABLES.EVENT_CONFIG:
      return { $id: 'singleton', isVotingOpen: scenario.isVotingOpen };
    case CORE_TABLES.BINGO_CARDS:
      return { $id: rowId, cardSerial: 'B27-RT01-0001', status: scenario.cardStatus ?? 'ACTIVATED' };
    case CORE_TABLES.BOOTHS:
      return { $id: rowId, code: 'CS-01', projectTitle: 'Round Trip Project' };
    case CORE_TABLES.AWARDS:
      return { $id: rowId, slotNumber: 1, title: "People's Choice", isActive: true };
    case CORE_TABLES.BOOTH_AWARD_TALLIES:
      return { $id: rowId, boothId: BOOTH_ID, awardId: AWARD_ID, voteCount: 4 };
    case CORE_TABLES.IDEMPOTENCY_LOGS:
      if (!scenario.receiptBody) throw { code: 404 };
      return { $id: rowId, idempotencyKey: 'stored', responseStatus: 200, responseBody: scenario.receiptBody };
    default:
      throw { code: 404 };
  }
}

const broadcastTables: string[] = [];
const tablesDB = getTablesDB();
const spies = [
  mock.method(tablesDB, 'getRow', (params: { tableId: string; rowId: string }) =>
    tracked('getRow', params.tableId, () => rowFor(params.tableId, params.rowId))),
  mock.method(tablesDB, 'listRows', (params: { tableId: string }) =>
    tracked('listRows', params.tableId, () => ({
      total: 0,
      rows: params.tableId === CORE_TABLES.TICKET_STUBS
        ? [{ $id: 'stub-roundtrip-01', bingoCardId: 'card-roundtrip-01', slotNumber: 1, awardId: AWARD_ID, stubSerial: STUB_SERIAL, status: scenario.stubStatus ?? 'ACTIVATED' }]
        : [],
    }))),
  mock.method(tablesDB, 'createTransaction', () => tracked('createTransaction', undefined, () => ({ $id: 'tx-roundtrip' }))),
  mock.method(tablesDB, 'updateTransaction', () => tracked('updateTransaction', undefined, () => ({ $id: 'tx-roundtrip' }))),
  mock.method(tablesDB, 'createOperations', (params: { operations: Array<Record<string, unknown>> }) =>
    tracked('createOperations', undefined, () => {

      stagedOperations.push(...params.operations);
      return { $id: 'tx-roundtrip' };
    })),
  mock.method(tablesDB, 'updateRow', () => tracked('updateRow', undefined, () => ({}))),
  mock.method(tablesDB, 'incrementRowColumn', () => tracked('incrementRowColumn', undefined, () => ({}))),
  // Broadcast writes go through a separate client; leave them pending forever.
  mock.method(TablesDB.prototype, 'createRow', (params: { tableId: string }) => {

    broadcastTables.push(params.tableId);
    return new Promise(() => undefined);
  }),
  mock.method(headers, 'cookies', async () => ({
    get: (name: string) => name === 'itech2027_session'
      ? {
          value: signSession({
            userId: account.$id,
            email: account.email,
            fullName: account.fullName,
            role: account.role,
            boothId: account.boothId,
            accountVersion: account.$updatedAt,
          }),
        }
      : undefined,
  })),
];

function submit(qrPayload: string): Promise<Response> {

  return POST(new Request('http://localhost/api/vote', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': IDEMPOTENCY_KEY },
    body: JSON.stringify({ qrPayload, boothId: BOOTH_ID }),
  }));
}

function validQr(): string {

  return encodeStubPayload(STUB_SERIAL, 1, process.env.EVENT_HMAC_SECRET as string);
}

async function main(): Promise<void> {

  // A response that waits on the never-settling broadcast would otherwise end the process silently.
  setTimeout(() => {
    console.error('FAIL test-vote-roundtrips: a request did not respond within 10 s');
    process.exit(1);
  }, 10_000);

  // (a), (b), (g), (h): happy path depth, account check first, one batched staging call.
  resetTracking({ isVotingOpen: true, receiptBody: null });
  const accepted = await submit(validQr());
  assert.equal(accepted.status, 200, '(h) response does not wait for the broadcast');
  assert.ok(broadcastTables.includes('votes'), '(i) the vote broadcast is captured, so the next check is meaningful');
  assert.ok(!broadcastTables.includes('system_events'), '(i) a vote writes no separate audit broadcast row');
  const acceptedBody = await accepted.json() as { totalVotesForAward: number; voteId: string };
  assert.equal(acceptedBody.totalVotesForAward, 5);
  assert.ok(maxDepth <= 6, `(a) expected at most 6 sequential Appwrite calls, got ${maxDepth}`);
  const depthOne = callLog.filter((call) => call.depth === 1);
  assert.deepEqual(depthOne.map((call) => call.tableId), [CORE_TABLES.USERS], '(b) account check runs alone and first');
  assert.equal(callLog.filter((call) => call.method === 'createOperations').length, 1, '(g) one staging call');
  const actionsByTable = stagedOperations.map((operation) => `${operation.action}:${operation.tableId}`).sort();
  assert.deepEqual(actionsByTable, [
    `create:${CORE_TABLES.AUDIT_LOGS}`,
    // The receipt and the stub claim.
    `create:${CORE_TABLES.IDEMPOTENCY_LOGS}`,
    `create:${CORE_TABLES.IDEMPOTENCY_LOGS}`,
    `create:${CORE_TABLES.VOTES}`,
    `increment:${CORE_TABLES.BOOTH_AWARD_TALLIES}`,
    `update:${CORE_TABLES.TICKET_STUBS}`,
  ]);
  const voteOperation = stagedOperations.find((operation) => operation.tableId === CORE_TABLES.VOTES);
  assert.equal(voteOperation?.rowId, 'stub-roundtrip-01', '(g) vote row id is the stub id');
  console.log(`PASS (a,b,g,h,i) happy path: ${maxDepth} sequential Appwrite calls, one staging call, no broadcast wait.`);

  // (c): a tampered QR never reaches the database.
  resetTracking({ isVotingOpen: true, receiptBody: null });
  assert.equal((await submit(`${validQr()}x`)).status, 400);
  assert.equal(callLog.length, 0, '(c) tampered QR makes no database call');
  console.log('PASS (c) tampered QR makes zero database calls.');

  // (d): a freeze is honored on the next request.
  resetTracking({ isVotingOpen: false, receiptBody: null });
  const frozen = await submit(validQr());
  assert.equal(frozen.status, 403);
  assert.equal((await frozen.json() as { error: string }).error, 'VOTING_IS_CLOSED');
  assert.equal(stagedOperations.length, 0, '(d) nothing staged while voting is closed');
  console.log('PASS (d) voting freeze rejects the next scan and stages nothing.');

  // (e): a retry with a matching receipt replays the stored body.
  const fingerprint = fingerprintRequest({ boothId: BOOTH_ID, stubSerial: STUB_SERIAL, slotNumber: 1 });
  void buildScopedIdempotencyKey;
  const storedBody = { ...acceptedBody, message: 'VOTE_ACCEPTED' };
  resetTracking({ isVotingOpen: true, receiptBody: encodeIdempotencyResponse(fingerprint, storedBody) });
  const replay = await submit(validQr());
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), storedBody);
  assert.equal(stagedOperations.length, 0, '(e) replay stages nothing');
  console.log('PASS (e) matching receipt replays the stored response.');

  // (f): the same key with a different request is a conflict.
  const otherFingerprint = fingerprintRequest({ boothId: BOOTH_ID, stubSerial: 'B27-RT01-0002-S1', slotNumber: 1 });
  resetTracking({ isVotingOpen: true, receiptBody: encodeIdempotencyResponse(otherFingerprint, storedBody) });
  const conflict = await submit(validQr());
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json() as { error: string }).error, 'IDEMPOTENCY_KEY_CONFLICT');
  assert.equal(stagedOperations.length, 0, '(f) conflict stages nothing');
  console.log('PASS (f) mismatched receipt returns IDEMPOTENCY_KEY_CONFLICT.');

  // (j): a voided card is named as voided, an unsold card is not.
  for (const [stubStatus, cardStatus, error] of [
    ['VOID', 'VOID', 'CARD_VOIDED'],
    ['INACTIVE', 'VOID', 'CARD_VOIDED'],
    ['ACTIVATED', 'VOID', 'CARD_VOIDED'],
    ['INACTIVE', 'GENERATED', 'TICKET_NOT_ACTIVATED'],
  ]) {
    resetTracking({ isVotingOpen: true, receiptBody: null, stubStatus, cardStatus });
    const refused = await submit(validQr());
    assert.equal(refused.status, 400);
    assert.equal((await refused.json() as { error: string }).error, error, `(j) stub ${stubStatus}, card ${cardStatus}`);
    assert.equal(stagedOperations.length, 0, '(j) nothing staged');
  }
  console.log('PASS (j) voided and unsold cards give different errors.');
}

main().catch((error: unknown) => {
  console.error('FAIL test-vote-roundtrips', error);
  process.exitCode = 1;
}).finally(() => {
  for (const spy of spies) spy.mock.restore();
  // The pending broadcast promise would otherwise keep the process alive.
  setImmediate(() => process.exit(process.exitCode ?? 0));
});
