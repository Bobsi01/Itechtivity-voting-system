import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { Query } from 'node-appwrite';

process.env.NEXTAUTH_SECRET = 'isolated-staff-reads-session-secret-value';

const headers = require('next/headers') as typeof import('next/headers');
const { getTablesDB, CORE_TABLES } = require('../db/tablesdb') as typeof import('../db/tablesdb');
const { signSession } = require('../auth/session') as typeof import('../auth/session');
const { getAwardsCached } = require('../cache/reference-data') as typeof import('../cache/reference-data');
const { GET: getBooths } = require('../../app/api/booths/route') as typeof import('../../app/api/booths/route');
const { GET: getStats } = require('../../app/api/admin/stats/route') as typeof import('../../app/api/admin/stats/route');
const { GET: getHistory } = require('../../app/api/history/route') as typeof import('../../app/api/history/route');

type StaffRole = 'EXHIBITOR' | 'ADMIN' | 'REGISTRATION';

const BOOTH_ID = 'booth-staff-reads';
let role: StaffRole = 'EXHIBITOR';
let calls: Array<{ method: string; tableId: string; queries: string[]; depth: number }> = [];
let finishedDepth = 0;

function accountFor(currentRole: StaffRole) {

  return {
    $id: `user-${currentRole.toLowerCase()}`,
    $updatedAt: '2026-12-10T00:00:00.000Z',
    email: `${currentRole.toLowerCase()}@example.test`,
    fullName: `${currentRole} Tester`,
    role: currentRole,
    boothId: currentRole === 'EXHIBITOR' ? BOOTH_ID : null,
  };
}

async function tracked<T>(method: string, tableId: string, queries: string[], result: () => T): Promise<T> {

  const depth = finishedDepth + 1;
  calls.push({ method, tableId, queries, depth });
  await new Promise((resolve) => setImmediate(resolve));
  finishedDepth = Math.max(finishedDepth, depth);
  return result();
}

function rowFor(tableId: string, rowId: string): Record<string, unknown> {

  if (tableId === CORE_TABLES.USERS) return accountFor(role);
  if (tableId === CORE_TABLES.EVENT_CONFIG) return { $id: 'singleton', isVotingOpen: true, isRegistrationOpen: false };
  if (tableId === CORE_TABLES.BOOTHS) return { $id: rowId, code: 'CS-07', projectTitle: 'Staff Reads', capstoneCategory: 'Web', tableNumber: '7', logoUrl: null };
  throw { code: 404 };
}

function listFor(tableId: string): Array<Record<string, unknown>> {

  if (tableId === CORE_TABLES.AWARDS) return [{ $id: 'award-1', slotNumber: 1, title: "People's Choice", isActive: true, description: null }];
  if (tableId === CORE_TABLES.BOOTH_AWARD_TALLIES) return [{ $id: 'tally-1', boothId: BOOTH_ID, awardId: 'award-1', voteCount: 3 }];
  if (tableId === CORE_TABLES.VOTES) return [{ $id: 'vote-1', $createdAt: '2026-12-10T01:00:00.000Z', stubSerial: 'S-1', awardId: 'award-1', awardTitle: "People's Choice", scannedAt: '2026-12-10T01:00:00.000Z' }];
  if (tableId === CORE_TABLES.EVENT_CONFIG) return [{ $id: 'singleton', isVotingOpen: true, isRegistrationOpen: false }];
  if (tableId === CORE_TABLES.REGISTRATION_TRANSACTIONS) return [{ $id: 'reg-1', $createdAt: '2026-12-10T01:00:00.000Z', quantityBought: 2, buyerName: 'A', buyerType: 'VISITOR', cardSerialsText: 'X-1, X-2' }];
  return [];
}

const tablesDB = getTablesDB();
const spies = [
  mock.method(tablesDB, 'getRow', (params: { tableId: string; rowId: string }) =>
    tracked('getRow', params.tableId, [], () => rowFor(params.tableId, params.rowId))),
  mock.method(tablesDB, 'listRows', (params: { tableId: string; queries?: string[] }) =>
    tracked('listRows', params.tableId, params.queries ?? [], () => ({ total: 0, rows: listFor(params.tableId) }))),
  mock.method(headers, 'cookies', async () => ({
    get: (name: string) => {

      if (name !== 'itech2027_session') return undefined;
      const account = accountFor(role);
      return { value: signSession({ userId: account.$id, email: account.email, fullName: account.fullName, role: account.role, boothId: account.boothId, accountVersion: account.$updatedAt }) };
    },
  })),
];

function reset(nextRole: StaffRole): void {

  role = nextRole;
  calls = [];
  finishedDepth = 0;
}

async function main(): Promise<void> {

  await getAwardsCached();

  reset('EXHIBITOR');
  const boothResponse = await getBooths(new Request('http://localhost/api/booths'));
  const boothBody = await boothResponse.json() as { booth: Record<string, unknown> };
  assert.equal(boothResponse.status, 200);
  assert.ok(calls.length <= 6, `exhibitor tally makes at most 6 Appwrite calls, made ${calls.length}`);
  assert.ok(Math.max(...calls.map((call) => call.depth)) <= 3, 'account check, one parallel wave, then the voided check');
  assert.ok(!calls.some((call) => call.tableId === CORE_TABLES.AWARDS), 'awards come from the memo');
  assert.deepEqual(Object.keys(boothBody.booth).sort(), ['awardTallies', 'capstoneCategory', 'code', 'id', 'logoUrl', 'projectTitle', 'recentScans', 'tableNumber', 'totalVotes']);
  const votesCall = calls.find((call) => call.tableId === CORE_TABLES.VOTES);
  assert.ok(votesCall?.queries.includes(Query.select(['$id', '$createdAt', 'stubSerial', 'awardId', 'awardTitle', 'scannedAt'])), 'recent votes select only displayed columns');
  console.log(`PASS exhibitor tally: ${calls.length} calls in 3 waves, awards from memo, response shape unchanged.`);

  reset('ADMIN');
  const statsResponse = await getStats();
  const statsBody = await statsResponse.json() as { config: { isRegistrationOpen?: boolean } };
  assert.equal(statsResponse.status, 200);
  assert.equal(statsBody.config.isRegistrationOpen, false, 'stats carries isRegistrationOpen so the dashboard needs no second call');
  console.log('PASS admin stats returns isRegistrationOpen.');

  reset('REGISTRATION');
  const historyResponse = await getHistory(new Request('http://localhost/api/history'));
  const historyBody = await historyResponse.json() as { stats: { totalTransactions: number; totalCardsBound: number } };
  assert.equal(historyResponse.status, 200);
  const displayCall = calls.find((call) => call.tableId === CORE_TABLES.REGISTRATION_TRANSACTIONS && call.queries.includes(Query.limit(100)));
  assert.ok(displayCall, 'cashier history lists its display rows with one limit-100 call');
  const statsCall = calls.find((call) => call.tableId === CORE_TABLES.REGISTRATION_TRANSACTIONS && call.queries.includes(Query.select(['$id', 'quantityBought'])));
  assert.ok(statsCall, 'cashier totals read only the quantity column');
  assert.equal(historyBody.stats.totalCardsBound, 2);
  console.log('PASS cashier history: bounded display read, totals from a narrow column read.');
}

main().catch((error: unknown) => {
  console.error('FAIL test-staff-reads', error);
  process.exitCode = 1;
}).finally(() => {
  for (const spy of spies) spy.mock.restore();
});
