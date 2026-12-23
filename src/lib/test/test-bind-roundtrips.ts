import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { TablesDB } from 'node-appwrite';

process.env.NEXTAUTH_SECRET = 'isolated-bind-roundtrip-session-secret-value';
process.env.APPWRITE_API_KEY = 'isolated-roundtrip-test-key';
process.env.APPWRITE_ENDPOINT = 'https://roundtrip.invalid/v1';

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession } = require('../auth/session') as typeof import('../auth/session');
const { rateLimiter } = require('../security/rate-limiter') as typeof import('../security/rate-limiter');
const { POST } = require('../../app/api/registration/bind/route') as typeof import('../../app/api/registration/bind/route');

const SERIALS = ['B27-BIND-0001', 'B27-BIND-0002', 'B27-BIND-0003'];

const account = {
  $id: 'user-bind-roundtrip',
  $updatedAt: '2026-12-10T00:00:00.000Z',
  email: 'bind@example.test',
  fullName: 'Bind Round Trip',
  role: 'REGISTRATION' as const,
  boothId: null,
};

interface Scenario {
  isRegistrationOpen: boolean;
  cardStatus: 'GENERATED' | 'ACTIVATED' | 'VOID';
}

let scenario: Scenario = { isRegistrationOpen: true, cardStatus: 'GENERATED' };
let stagedOperations: Array<Record<string, unknown>> = [];
let stagingCalls = 0;
let finishedDepth = 0;
let maxDepth = 0;

// Same depth rule as test-vote-roundtrips: parallel calls share a depth, sequential ones do not.
async function tracked<T>(result: () => T): Promise<T> {

  const depth = finishedDepth + 1;
  maxDepth = Math.max(maxDepth, depth);
  await new Promise((resolve) => setImmediate(resolve));
  finishedDepth = Math.max(finishedDepth, depth);
  return result();
}

function resetTracking(next: Scenario): void {

  scenario = next;
  stagedOperations = [];
  stagingCalls = 0;
  finishedDepth = 0;
  maxDepth = 0;
  rateLimiter.reset(`reg:${account.$id}`);
}

function rowFor(tableId: string, rowId: string): Record<string, unknown> {

  if (tableId === CORE_TABLES.USERS) return account;
  if (tableId === CORE_TABLES.EVENT_CONFIG) return { $id: 'singleton', isRegistrationOpen: scenario.isRegistrationOpen };
  if (tableId === CORE_TABLES.DEMOGRAPHIC_STATS) return { $id: rowId, buyerType: rowId, transactionCount: 2, cardsSold: 4 };
  throw { code: 404 };
}

function listFor(tableId: string): Array<Record<string, unknown>> {

  if (tableId === CORE_TABLES.BINGO_CARDS) {
    return SERIALS.map((cardSerial, index) => ({ $id: `card-${index}`, cardSerial, status: scenario.cardStatus }));
  }
  if (tableId === CORE_TABLES.TICKET_STUBS) {
    return SERIALS.flatMap((_, cardIndex) =>
      Array.from({ length: 6 }, (__, slot) => ({ $id: `stub-${cardIndex}-${slot}`, bingoCardId: `card-${cardIndex}`, status: 'INACTIVE' })));
  }
  return [];
}

const tablesDB = getTablesDB();
const spies = [
  mock.method(tablesDB, 'getRow', (params: { tableId: string; rowId: string }) => tracked(() => rowFor(params.tableId, params.rowId))),
  mock.method(tablesDB, 'listRows', (params: { tableId: string }) => tracked(() => ({ total: 0, rows: listFor(params.tableId) }))),
  mock.method(tablesDB, 'createTransaction', () => tracked(() => ({ $id: 'tx-bind' }))),
  mock.method(tablesDB, 'updateTransaction', () => tracked(() => ({ $id: 'tx-bind' }))),
  mock.method(tablesDB, 'createOperations', (params: { operations: Array<Record<string, unknown>> }) => tracked(() => {

    stagingCalls += 1;
    stagedOperations.push(...params.operations);
    return { $id: 'tx-bind' };
  })),
  mock.method(TablesDB.prototype, 'createRow', () => new Promise(() => undefined)),
  mock.method(TablesDB.prototype, 'createRows', () => new Promise(() => undefined)),
  mock.method(TablesDB.prototype, 'updateRows', () => new Promise(() => undefined)),
  mock.method(headers, 'cookies', async () => ({
    get: (name: string) => name === 'itech2027_session'
      ? { value: signSession({ userId: account.$id, email: account.email, fullName: account.fullName, role: account.role, boothId: null, accountVersion: account.$updatedAt }) }
      : undefined,
  })),
];

function submit(key: string, paymentMethod = 'CASH'): Promise<Response> {

  return POST(new Request('http://localhost/api/registration/bind', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ buyerType: 'VISITOR', paymentMethod, buyerName: 'Round Trip Buyer', cardSerials: SERIALS, amountPaid: 1 }),
  }));
}

function recordedPayment(): unknown {

  const sale = stagedOperations.find((operation) => operation.tableId === CORE_TABLES.REGISTRATION_TRANSACTIONS);
  const { paymentMethod, amountPaid } = sale?.data as Record<string, unknown>;
  return { paymentMethod, amountPaid };
}

async function main(): Promise<void> {

  setTimeout(() => {
    console.error('FAIL test-bind-roundtrips: a request did not respond within 10 s');
    process.exit(1);
  }, 10_000);

  resetTracking({ isRegistrationOpen: true, cardStatus: 'GENERATED' });
  const bound = await submit('bind-roundtrip-key-01');
  assert.equal(bound.status, 200, 'bind succeeds without waiting on the broadcast');
  assert.ok(maxDepth <= 6, `expected at most 6 sequential Appwrite calls, got ${maxDepth}`);
  assert.equal(stagingCalls, 1, 'every write is staged in one request');
  const summary = stagedOperations.map((operation) => `${operation.action}:${operation.tableId}`).sort();
  assert.deepEqual(summary, [
    `bulkCreate:${CORE_TABLES.CARD_ACTIVATIONS}`,
    `bulkUpdate:${CORE_TABLES.BINGO_CARDS}`,
    `bulkUpdate:${CORE_TABLES.TICKET_STUBS}`,
    `create:${CORE_TABLES.AUDIT_LOGS}`,
    `create:${CORE_TABLES.IDEMPOTENCY_LOGS}`,
    `create:${CORE_TABLES.REGISTRATION_TRANSACTIONS}`,
    `increment:${CORE_TABLES.DEMOGRAPHIC_STATS}`,
    `increment:${CORE_TABLES.DEMOGRAPHIC_STATS}`,
  ]);
  const activations = stagedOperations.find((operation) => operation.tableId === CORE_TABLES.CARD_ACTIVATIONS);
  assert.deepEqual((activations?.data as Array<{ $id: string; bingoCardId: string }>).map((row) => row.$id === row.bingoCardId), [true, true, true],
    'activation row IDs equal card IDs so a concurrent bind fails at commit');
  assert.deepEqual(recordedPayment(), { paymentMethod: 'CASH', amountPaid: 150 }, 'the server sets the amount, not the request');
  console.log(`PASS bind happy path: ${maxDepth} sequential Appwrite calls, one staging call.`);

  for (const [method, amountPaid] of [['GCASH', 150], ['COMPLIMENTARY', 0]] as const) {
    resetTracking({ isRegistrationOpen: true, cardStatus: 'GENERATED' });
    assert.equal((await submit(`bind-payment-${method}`, method)).status, 200);
    assert.deepEqual(recordedPayment(), { paymentMethod: method, amountPaid });
  }
  console.log('PASS payment method and amount are stored with the sale.');

  resetTracking({ isRegistrationOpen: false, cardStatus: 'GENERATED' });
  const closed = await submit('bind-roundtrip-key-02');
  assert.equal(closed.status, 403);
  assert.equal(stagingCalls, 0, 'nothing staged while registration is closed');
  console.log('PASS registration closed stages nothing.');

  resetTracking({ isRegistrationOpen: true, cardStatus: 'ACTIVATED' });
  const already = await submit('bind-roundtrip-key-03');
  assert.equal(already.status, 400);
  assert.equal(stagingCalls, 0, 'nothing staged when a card is already bound');
  console.log('PASS already-bound card stages nothing.');

  resetTracking({ isRegistrationOpen: true, cardStatus: 'VOID' });
  const voided = await submit('bind-roundtrip-key-04');
  assert.equal(voided.status, 400);
  assert.deepEqual(await voided.json(), { success: false, error: `VOIDED_CARDS: Voided cards cannot be sold: ${SERIALS.join(', ')}` });
  assert.equal(stagingCalls, 0, 'nothing staged when a card is void');
  console.log('PASS voided cards are named as voided.');
}

main().catch((error: unknown) => {
  console.error('FAIL test-bind-roundtrips', error);
  process.exitCode = 1;
}).finally(() => {
  for (const spy of spies) spy.mock.restore();
  setImmediate(() => process.exit(process.exitCode ?? 0));
});
