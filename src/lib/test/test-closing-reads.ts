import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { Query } from 'node-appwrite';

process.env.NEXTAUTH_SECRET = 'isolated-closing-reads-session-secret-value';
process.env.APPWRITE_API_KEY = 'isolated-closing-reads-test-key';
process.env.APPWRITE_ENDPOINT = 'https://closing-reads.invalid/v1';

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession } = require('../auth/session') as typeof import('../auth/session');
const { GET: getStats } = require('../../app/api/admin/stats/route') as typeof import('../../app/api/admin/stats/route');
const { POST: checkCard } = require('../../app/api/cards/validate/route') as typeof import('../../app/api/cards/validate/route');

const account = {
  $id: 'user-closing-reads',
  $updatedAt: '2026-12-10T00:00:00.000Z',
  email: 'admin@example.test',
  fullName: 'Closing Reads',
  role: 'ADMIN' as const,
  boothId: null,
};

const card = {
  $id: 'card-1',
  cardSerial: 'B27-B01-0001',
  masterQrHash: 'MASTER:B27-B01-0001',
  status: 'ACTIVATED',
  activatedAt: '2026-12-10T01:00:00.000Z',
  transactionId: 'sale-1',
  pdfBatchId: null,
};

const voidedSoldQueries = [Query.equal('status', 'VOID'), Query.isNotNull('transactionId')];

let isVotingOpen = true;
let storedCards: Array<typeof card> = [card];
let voidedSoldTotal = 0;

const tablesDB = getTablesDB();
mock.method(tablesDB, 'getRow', async (params: { tableId: string }) =>
  params.tableId === CORE_TABLES.USERS
    ? account
    : { $id: 'singleton', eventName: 'Secret event name', isVotingOpen, isRegistrationOpen: false, isAwardsLocked: true });
mock.method(tablesDB, 'listRows', async (params: { tableId: string; queries?: string[] }) => {
  if (params.tableId !== CORE_TABLES.BINGO_CARDS) return { total: 0, rows: [] };
  const isVoidedSoldCount = voidedSoldQueries.every((query) => params.queries?.includes(query));
  return { total: isVoidedSoldCount ? voidedSoldTotal : 0, rows: storedCards };
});
mock.method(headers, 'cookies', async () => ({
  get: (name: string) => name === 'itech2027_session'
    ? { value: signSession({ userId: account.$id, email: account.email, fullName: account.fullName, role: account.role, boothId: null, accountVersion: account.$updatedAt }) }
    : undefined,
}));

async function check(code: string): Promise<{ status: number; body: Record<string, unknown> }> {

  const response = await checkCard(new Request('http://localhost/api/cards/validate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  }));
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

async function testChecker(): Promise<void> {

  for (const state of [true, false]) {
    isVotingOpen = state;
    const found = await check('B27-B01-0001');
    assert.equal(found.status, 200);
    assert.equal(found.body.isVotingOpen, state, 'the checker says whether voting is open');
    assert.deepEqual(
      Object.keys(found.body).sort(),
      ['card', 'demographics', 'isVotingOpen', 'stubs', 'stubsSummary', 'success'],
      'nothing else from the event settings is public'
    );
    assert.ok(!JSON.stringify(found.body).includes('Secret event name'));
  }

  storedCards = [];
  const unknown = await check('B27-B09-0001');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.message, 'No card found with that code. Check the code on your card, or go to the registration counter.');
  storedCards = [card];

  console.log('PASS card checker: voting state only, and an unknown code says what to do next.');
}

async function testVoidedCount(): Promise<void> {

  voidedSoldTotal = 2;
  const response = await getStats();
  assert.equal(response.status, 200);
  const body = await response.json() as { counts: Record<string, number> };
  assert.equal(body.counts.voidedSoldCards, 2, 'voided cards that were sold are counted');

  console.log('PASS admin stats: counts the sold cards that were voided.');
}

testChecker()
  .then(testVoidedCount)
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error('FAIL test-closing-reads', error);
    process.exit(1);
  });
